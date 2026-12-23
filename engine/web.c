/* EPIC5's dumb screen, adapted for supervised, headless IRC connections. */
#include "irc.h"
#include "cJSON.h"
#include "commands.h"
#include "hook.h"
#include "ircaux.h"
#include "lastlog.h"
#include "log.h"
#include "names.h"
#include "output.h"
#include "server.h"
#include "web.h"
#include "who.h"
#include "window.h"
#include <errno.h>

int web_hide_channel;
const char *web_relay_port;
static const char *input_target;
static const char *script_dir;

/* Native server refnums are reusable. The supervisor issues a fresh route
 * for every connection, including reconnects to the very same host. */
#define WEB_SERVERS 64
int web_multiple;
int web_member;
static int confined;
static int guest;
static struct route {
    unsigned id;
    int window, started;
    char username[31];
} routes[WEB_SERVERS];

static unsigned route_id(int server)
{
    return server >= 0 && server < WEB_SERVERS ? routes[server].id : 0;
}

const char *web_username(int server)
{
    if (!route_id(server) || !routes[server].username[0])
        return NULL;
    return routes[server].username;
}

int web_can_connect(int server)
{
    if (!route_id(server) || routes[server].started)
        return 0;
    routes[server].started = 1;
    routes[server].window = get_server_current_window(server);
    return 1;
}

/* Identify the loopback stream before EPIC5 sends any registration data.
 * This private line never goes through hooks or to the remote IRC server. */
int web_relay_hello(int server, int fd)
{
    char line[48];
    unsigned id = route_id(server);
    int n = snprintf(line, sizeof line, "GHOSTLIGHT %u\r\n", id);
    if (web_member) {
        /* DNS and the single loopback connect need privileges that scripts
         * must never inherit. Apply the policy before even the first /load. */
        if (confined || !web_member_sandbox())
            _exit(1);
        confined = 1;
    }
    if (!id || write(fd, line, n) != n)
        return 0;
    if (web_member)
        load_ircrc();
    return 1;
}

static void attach_server(unsigned id, char *fields)
{
    char *host = strsep(&fields, "\t");
    char *port = strsep(&fields, "\t");
    char *nick = strsep(&fields, "\t");
    char *user = strsep(&fields, "\t");
    if (!host || !port || !nick || !user || !fields || !*fields ||
        !*host || strlen(host) > 253 || !*user || strlen(user) > 30 ||
        !*nick || strlen(nick) > 30 || strlen(port) > 5 ||
        atoi(port) < 1 || atoi(port) > 65535)
        return;

    int server = web_new_server(host, atoi(port), nick);
    if (server < 0 || server >= WEB_SERVERS)
        _exit(1);
    struct route *route = &routes[server];
    route->id = id;
    strlcpy(route->username, user, sizeof route->username);
    set_server_default_realname(server, fields);
    /* Reuse a detached window only after clearing its old context. */
    if (!route->window)
        route->window = new_window(-1);
    if (route->window < 1 || set_window_server(route->window, server) < 0)
        _exit(1);
}

int web_init(void)
{
    const char *port = getenv("GHOSTLIGHT_RELAY_PORT");
    web_member = getenv("GHOSTLIGHT_MEMBER") != NULL;
    if (web_member && (!port || !getenv("GHOSTLIGHT_MULTIPLE")))
        return 0;
    int flags = fcntl(3, F_GETFL);
    if (flags < 0 || (flags & O_ACCMODE) == O_RDONLY ||
        fcntl(3, F_SETFD, FD_CLOEXEC) < 0 || fcntl(3, F_SETFL, flags & ~O_NONBLOCK) < 0) {
        fputs("Headless mode requires a display pipe on fd 3\n", stderr);
        return 0;
    }
    if (port) {
        if (strlen(port) > 5 || port[strspn(port, "0123456789")] ||
            atoi(port) < 1 || atoi(port) > 65535) {
            fputs("Invalid relay port\n", stderr);
            return 0;
        }
        /* Keep this independent of any later /SETENV calls. */
        web_relay_port = malloc_strdup(port);
        if (getenv("GHOSTLIGHT_MULTIPLE")) {
            web_multiple = 1;
            guest = getenv("GHOSTLIGHT_GUEST") != NULL;
            routes[0].id = 1;
            strlcpy(routes[0].username, nonull(getenv("IRCUSER")), sizeof routes[0].username);
        }
        const char *dir = getenv("GHOSTLIGHT_SCRIPT_DIR");
        if (dir && *dir)
            script_dir = malloc_strdup(dir);
    }
    return 1;
}

/* For text known to exceed the limit, stop before a UTF-8 code point
 * straddling it. Preserve native clipping for legacy /RECODE bytes. */
size_t web_prefix(const char *text, size_t limit)
{
    size_t pos = limit;
    ptrdiff_t width;
    while (pos && limit - pos < 3 && (text[pos] & 0xc0) == 0x80)
        pos--;
    if (pos < limit && next_code_point2(text + pos, &width, 0) > 0 &&
        pos + (size_t)width > limit)
        return pos;
    return limit;
}

/* Aliases can grow after input validation. Refuse an overlong message
 * before local echo rather than showing text the recipient won't get. */
int web_message_fits(const char *command, const char *target, const char *message)
{
    /* "COMMAND target :message", optionally wrapped in CTCP ACTION. */
    size_t overhead = !strcmp(command, "ACTION") ?
        strlen("PRIVMSG  :\001ACTION \001") : strlen(command) + 3;
    if (overhead + strlen(target) + strlen(message) <= MAX_PROTOCOL_SIZE)
        return 1;
    say("Message exceeds IRC line length");
    return 0;
}

/* A target to send_text() can also mean a command, file, process, or raw
 * connection. Only allow single IRC destinations in the routing field. */
static int valid_target(char *target)
{
    size_t length = strlen(target);
    if (!length || length > 200)
        return 0;
    if (!strcmp(target, "*"))
        return 1;
    if (!strchr("#&+!", *target))
        return strcmp(target, "0") && check_nickname(target, 1) && strlen(target) == length;
    for (unsigned char *p = (unsigned char *)target; *p; p++)
        if (*p <= ' ' || *p == 127 || *p == ',' || *p == ':')
            return 0;
    return length > 1;
}

/* Match actual outgoing commands after alias expansion and send hooks.
 * The nick can disappear from formatted output. Match the numeric's
 * original arguments in FIFO order before EPIC5 pastes them together. */
#define LOOKUP_SLOTS 64
static struct lookup {
    struct web_lookup key;
    char nick[NICKNAME_LEN + 1];
    char origin[201]; /* valid_target() */
    unsigned route;
    time_t expires;
} lookups[LOOKUP_SLOTS];
static size_t next_lookup;
static unsigned long long lookup_id;
struct web_lookup web_current_lookup;

static void remember_lookup(const char *type, const char *nick)
{
    struct lookup *item = &lookups[next_lookup];
    next_lookup = (next_lookup + 1) % LOOKUP_SLOTS;
    item->key = (struct web_lookup){ type, lookup_id };
    strlcpy(item->nick, nick, sizeof item->nick);
    strlcpy(item->origin, input_target ? input_target : "*", sizeof item->origin);
    item->route = route_id(from_server);
    item->expires = time(NULL) + 60;
}

void web_lookup_sent(const char *line)
{
    if (!my_strnicmp(line, "LINKS", 5) && (!line[5] || strchr(" \r\n", line[5]))) {
        lookup_id++;
        remember_lookup("links", "");
        return;
    }
    int whois = !my_strnicmp(line, "WHOIS ", 6);
    if (!whois && my_strnicmp(line, "WHOWAS ", 7))
        return;
    char *args = LOCAL_COPY(line + (whois ? 6 : 7)), *rest;
    char *list = strtok_r(args, " \r\n", &rest);
    if (!list)
        return;
    char *second = strtok_r(NULL, " \r\n", &rest);
    if (whois && second)
        list = second; /* WHOIS server nick */
    if (*list == ':')
        list++;
    lookup_id++;
    for (char *nick = strtok_r(list, ",", &rest); nick; nick = strtok_r(NULL, ",", &rest)) {
        if (strlen(nick) > NICKNAME_LEN || strpbrk(nick, "*?"))
            continue;
        remember_lookup(whois ? "whois" : "whowas", nick);
    }
}

const char *web_lookup_target(int numeric, const char *nick)
{
    web_current_lookup = (struct web_lookup){0};
    const char *type;
    switch (numeric) {
    case 364: case 365:
        type = "links";
        nick = "";
        break;
    case 314: case 369: case 406:
        type = "whowas";
        break;
    case 312:
        type = NULL; /* shared by WHOIS and WHOWAS */
        break;
    case 275: case 276: case 301: case 307: case 310:
    case 311: case 313: case 317: case 318: case 319: case 320:
    case 330: case 335: case 338: case 350: case 378: case 379: case 401: case 671:
        type = "whois";
        break;
    default:
        return NULL;
    }
    if (!nick)
        return NULL;
    time_t now = time(NULL);
    for (size_t i = 0; i < LOOKUP_SLOTS; i++) {
        struct lookup *item = &lookups[(next_lookup + i) % LOOKUP_SLOTS];
        if (item->route != route_id(from_server) || item->expires <= now || (type && strcmp(type, item->key.type)) ||
            server_stricmp(nick, item->nick, from_server))
            continue;
        if (numeric == 318 || numeric == 365 || numeric == 369)
            item->expires = 0;
        web_current_lookup = item->key;
        return strcmp(item->origin, "*") ? item->origin : NULL;
    }
    return NULL;
}

/* Run outside the socket callback, after EPIC5 has finished processing
 * hooks and deferred commands. Never let a stale timer target a new route. */
void web_reap_servers(void)
{
    if (web_member)
        web_member_progress();
    for (int i = 0; i < WEB_SERVERS; i++) {
        struct route *route = &routes[i];
        if (!route->id || get_server_state(i) != SERVER_CLOSED)
            continue;
        int window = route->window, old_server = from_server;
        int old_window = get_window_refnum(0);
        from_server = i;
        if (window > 0) {
            make_window_current_informally(window);
            if (get_window_equery(window))
                windowcmd_query(window, NULL);
            truncate_lastlog(window);
            set_window_server(window, NOSERV);
        }
        web_remove_server(i);
        web_cancel_timers(i, window);
        web_cancel_processes(i);
        if (primary_server == i)
            primary_server = NOSERV;
        make_window_current_informally(old_window);
        from_server = old_server == i ? NOSERV : old_server;
        *route = (struct route){ .window = window };
    }
}

static void write_record(cJSON *row);

/* Acknowledge even lines hidden by hooks for the per-relay input barrier. */
void web_received(int server)
{
    if (!web_relay_port)
        return;
    cJSON *row = cJSON_CreateObject();
    cJSON_AddStringToObject(row, "web", "received");
    if (web_multiple)
        cJSON_AddNumberToObject(row, "route", route_id(server));
    write_record(row);
    cJSON_Delete(row);
}

/* Stage users share the client's IRC features, never its scripting language.
 * Match validNick() and roomName() even for destinations inside /MSG. EPIC
 * also accepts files, processes and command lists in place of a nickname. */
static int stage_nick(const char *name)
{
    if (*name < 'A' || *name > '}' || strlen(name) > 30)
        return 0;
    for (const char *p = name + 1; *p; p++)
        if (!(*p >= 'A' && *p <= '}') && !(*p >= '0' && *p <= '9') && *p != '-')
            return 0;
    return 1;
}

#define ROOM_CHARS "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-"
static int stage_room(const char *name)
{
    return *name == '#' && name[1] && strlen(name) <= 50 &&
           !name[1 + strspn(name + 1, ROOM_CHARS)];
}

static int stage_chat(const char *target)
{
    return stage_nick(target) || (stage_room(target) && im_on_channel(target, from_server));
}

/* Split only on literal spaces. No quoting, expansion or command chaining. */
static char *stage_word(char **args)
{
    char *word = *args;
    *args += strcspn(word, " ");
    if (**args) {
        *(*args)++ = '\0';
        *args += strspn(*args, " ");
    }
    return word;
}

static int stage_mode(char *target, char *args)
{
    if (*args && *args != '+' && *args != '-')
        target = stage_word(&args);
    if (!*args && (stage_room(target) || stage_nick(target))) {
        send_to_server("MODE %s", target);
        return 1;
    }
    if (!stage_room(target) || !im_on_channel(target, from_server))
        return 0;
    char *mode = stage_word(&args);
    if (strlen(mode) != 2 || !strchr("+-", mode[0]))
        return 0;
    if (strchr("imnpst", mode[1])) {
        if (*args)
            return 0;
    } else if (strchr("ov", mode[1])) {
        if (!stage_nick(args))
            return 0;
    } else if (strchr("beIq", mode[1])) {
        /* Some IRC networks use +q for channel owners. Accept only
         * explicit host masks for quiets, never a bare nickname. */
        if ((!*args && *mode != '+') || (*args && strchr(":+-", *args)) ||
            (*args && mode[1] == 'q' && !strpbrk(args, "!@")) ||
            strlen(args) > 256 || args[strspn(args, ROOM_CHARS "*?!@:/[]\\^{}|~`")])
            return 0;
    } else
        return 0;
    send_to_server("MODE %s %s%s%s", target, mode, *args ? " " : "", args);
    return 1;
}

static int stage_input(char *target, char *body)
{
    if (*body != '/') {
        if (!stage_chat(target))
            return 0;
        send_text(from_server, target, body, NULL, 1, 0);
        return 1;
    }

    char *args = body + (body[1] == '/' ? 2 : 1);
    char *verb = stage_word(&args);
    for (char *p = verb; *p; p++) {
        if (*p >= 'a' && *p <= 'z')
            *p -= 'a' - 'A';
        if (*p < 'A' || *p > 'Z')
            return 0;
    }
    if (!strcmp(verb, "MSG") || !strcmp(verb, "NOTICE") ||
        !strcmp(verb, "SAY") || !strcmp(verb, "ME")) {
        if (!strcmp(verb, "MSG") || !strcmp(verb, "NOTICE"))
            target = stage_word(&args);
        if (!stage_chat(target) || !*args)
            return 0;
        if (!strcmp(verb, "ME"))
            web_action(args);
        else
            send_text(from_server, target, args, !strcmp(verb, "NOTICE") ? "NOTICE" : NULL, 1, 0);
    } else if (!strcmp(verb, "ECHO"))
        put_it("%s", args);
    else if (!strcmp(verb, "AWAY"))
        set_server_away_message(from_server, args);
    else if ((!strcmp(verb, "WHOIS") || !strcmp(verb, "WHOWAS")) && stage_nick(args))
        send_to_server("%s %s", verb, args);
    else if (!strcmp(verb, "WHO")) {
        char *name = !*args || !strcmp(args, "*") ? target : args;
        if (!stage_room(name) && !stage_nick(name))
            return 0;
        whobase(from_server, name, NULL, NULL);
    } else if (!strcmp(verb, "LIST") && strlen(args) <= 64 &&
               !args[strspn(args, ROOM_CHARS "#*?")])
        send_to_server("LIST%s%s", *args ? " " : "", args);
    else if (!strcmp(verb, "NAMES") && stage_room(*args ? args : target))
        send_to_server("NAMES %s", *args ? args : target);
    else if (!strcmp(verb, "MODE"))
        return stage_mode(target, args);
    else if (!strcmp(verb, "TOPIC")) {
        int clear = !strncmp(args, "-#", 2);
        if (clear)
            args++;
        if (*args == '#')
            target = stage_word(&args);
        if (!stage_room(target) || (clear && *args))
            return 0;
        if (!clear && !*args)
            send_to_server("TOPIC %s", target);
        else if (im_on_channel(target, from_server))
            send_to_server_with_payload(args, "TOPIC %s", target);
        else
            return 0;
    } else if (!strcmp(verb, "INVITE")) {
        char *nick = stage_word(&args);
        if (*args)
            target = args;
        if (!stage_nick(nick) || !stage_room(target) || !im_on_channel(target, from_server))
            return 0;
        send_to_server("INVITE %s %s", nick, target);
    } else if (!strcmp(verb, "KICK")) {
        if (*args == '#')
            target = stage_word(&args);
        char *nick = stage_word(&args);
        if (!stage_nick(nick) || !stage_room(target) || !im_on_channel(target, from_server))
            return 0;
        send_to_server("KICK %s %s%s%s", target, nick, *args ? " :" : "", args);
    } else if (!*args && (!strcmp(verb, "LINKS") || !strcmp(verb, "TIME") ||
                          !strcmp(verb, "LUSERS") || !strcmp(verb, "MOTD") ||
                          !strcmp(verb, "VERSION")))
        send_to_server("%s", verb);
    else
        return 0;
    return 1;
}

static void run_input(char *line, size_t length)
{
    char *body;
    int channel, server, joined, display, context;
    int previous = web_hide_channel, exception = system_exception;

    if (!length || length > 4097 || line[length - 1] != '\n' ||
        memchr(line, '\0', length) || strchr(line, '\r') ||
        !(body = strchr(line, '\t')))
        return;
    line[length - 1] = '\0';
    *body++ = '\0';
    if (!valid_target(line) || !*body)
        return;
    if (guest) {
        if ((strcmp(line, "*") && !stage_nick(line) && !stage_room(line)) || strlen(body) > 400)
            return;
        for (unsigned char *p = (unsigned char *)body; *p; p++)
            if (*p < ' ' || *p == 127)
                return;
    }

    channel = strchr("#&+!", *line) != NULL;
    server = *line == '*';
    joined = channel && im_on_channel(line, from_server);
    context = message_from(line, LEVEL_OTHER);

    /* Use the native window machinery so that aliases, /ME, $T, $Q and $C
     * all see the same destination. Do not leave a prior channel selected
     * for commands typed in the network console or a private conversation. */
    display = swap_window_display(0);
    if (get_window_equery(0))
        windowcmd_query(0, NULL);
    if (!server && !channel) {
        char *query = line;
        windowcmd_query(0, &query);
    }
    swap_window_display(display);
    web_hide_channel = !joined;
    if (joined)
        set_channel_window(line, from_server, 0, 1);

    const char *previous_target = input_target;
    input_target = line;
    if (guest) {
        if (!stage_input(line, body))
            say("Unsupported Stage command or invalid arguments");
    } else if (do_hook(INPUT_LIST, "%s", body)) {
        if (*body == '/')
            parse_statement(body, 1, NULL);
        else if (server || (channel && !joined))
            say("Choose a joined channel or private conversation to send a message");
        else
            send_text(from_server, line, body, NULL, 1, 0);
    }

    input_target = previous_target;
    system_exception = exception;
    web_hide_channel = previous;
    pop_message_from(context);
}

/* Private stdin framing is parsed here, never expanded as EPIC5 source.
 * +id TAB host TAB port TAB nick TAB username TAB realname LF
 *  id TAB target TAB text LF */
void web_input(char *line, size_t length)
{
    if (web_member) {
        if (!confined)
            return;
        /* The supervisor may promote this guest once. Ordinary input always
         * starts with a numeric route and cannot synthesize this record. */
        if (guest && length == 8 && !memcmp(line, "!member\n", 8)) {
            guest = 0;
            return;
        }
        if (length && *line == '+')
            return;
    }
    if (!web_multiple) {
        run_input(line, length);
        return;
    }
    if (!length || length > 4120 || line[length - 1] != '\n' ||
        memchr(line, '\0', length) || strchr(line, '\r'))
        return;
    int attach = *line == '+';
    char *body = line + attach;
    char *key = strsep(&body, "\t");
    if (!body || !*key || strlen(key) > 9 || key[strspn(key, "0123456789")])
        return;
    unsigned id = atoi(key);
    if (!id)
        return;
    if (attach) {
        line[length - 1] = '\0';
        attach_server(id, body);
        return;
    }

    for (int i = 0; i < WEB_SERVERS; i++) {
        if (routes[i].id != id || !is_server_open(i))
            continue;
        int window = get_window_refnum(0), server = from_server;
        if (get_window_server(routes[i].window) != i ||
            make_window_current_informally(routes[i].window) < 0)
            return;
        from_server = i;
        run_input(body, length - (body - line));
        from_server = server;
        make_window_current_informally(window);
        return;
    }
}

/* /ECHO and script expansions can be arbitrarily long. Cap the two content
 * fields so even fully escaped records fit the server's display protocol. */
static void add_text(cJSON *row, const char *field, const char *value)
{
    const size_t limit = 16384;
    const char marker[] = " [truncated]";
    if (strlen(value) <= limit) {
        cJSON_AddStringToObject(row, field, value);
        return;
    }
    size_t keep = web_prefix(value, limit - (sizeof marker - 1));
    char *shorter = new_malloc(keep + sizeof marker);
    memcpy(shorter, value, keep);
    memcpy(shorter + keep, marker, sizeof marker);
    cJSON_AddStringToObject(row, field, shorter);
    new_free(&shorter);
}

static void write_record(cJSON *row)
{
    char *json = cJSON_PrintUnformatted(row);
    if (!json)
        _exit(1);
    size_t length = strlen(json);
    json[length++] = '\n';
    for (size_t written = 0; written < length;) {
        ssize_t n = write(3, json + written, length - written);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            _exit(1);
        written += n;
    }
    cJSON_free(json);
}

/* Keep runtime metadata independent from display text. A lookalike
 * /echo or server message must never be treated as an instruction. */
static cJSON *metadata(const char *type)
{
    cJSON *row = cJSON_CreateObject();
    cJSON_AddStringToObject(row, "web", type);
    return row;
}

int web_alias_name(const char *name)
{
    const char letters[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_";
    if (!name || !*name || !strchr(letters, *name) || strlen(name) > 64)
        return 0;
    for (name++; *name; name++)
        if (!strchr(letters, *name) && !strchr("0123456789.-", *name))
            return 0;
    return 1;
}

void web_names(const char *type, const char **names, size_t count)
{
    cJSON *row = metadata(type);
    cJSON *items = cJSON_AddArrayToObject(row, "names");
    for (size_t i = 0; i < count; i++)
        cJSON_AddItemToArray(items, cJSON_CreateString(names[i]));
    write_record(row);
    cJSON_Delete(row);
}

void web_hooks(const char **names, const size_t *counts, size_t count)
{
    cJSON *row = metadata("hooks");
    cJSON *hooks = cJSON_AddArrayToObject(row, "hooks");
    for (size_t i = 0; i < count; i++) {
        cJSON *item = cJSON_CreateObject();
        cJSON_AddStringToObject(item, "name", names[i]);
        cJSON_AddNumberToObject(item, "count", counts[i]);
        cJSON_AddItemToArray(hooks, item);
    }
    write_record(row);
    cJSON_Delete(row);
}

/* Only files from the runner's library can report a revision. Never pass
 * a filesystem path, script text, error text or alias body to this API. */
const char *web_script_name(const char *path)
{
    if (!script_dir || !path)
        return NULL;
    size_t n = strlen(script_dir);
    if (strncmp(script_dir, path, n) || path[n] != '/')
        return NULL;
    const char *name = path + n + 1;
    if (!*name || strlen(name) > 64 || strchr(name, '/'))
        return NULL;
    return name;
}

void web_loaded(const char *name, const char *digest, int errors, int line, const char *issue)
{
    cJSON *row = metadata("load");
    cJSON_AddStringToObject(row, "name", name);
    cJSON_AddStringToObject(row, "digest", digest);
    cJSON_AddNumberToObject(row, "errors", errors);
    if (line > 0)
        cJSON_AddNumberToObject(row, "line", line);
    if (issue)
        cJSON_AddStringToObject(row, "issue", issue);
    write_record(row);
    cJSON_Delete(row);
}

/* Registration emits a declaration only. EPIC5 never receives a callback
 * body, a variable expansion or a command to run from these records. */
static const char *option(const char *value, const char *const *choices)
{
    for (size_t i = 0; value && choices[i]; i++)
        if (!my_stricmp(value, choices[i]))
            return choices[i];
    return NULL;
}

BUILT_IN_COMMAND(webui)
{
    if (!web_relay_port)
        return;
    char *action = next_arg(args, &args);
    char *name = next_arg(args, &args);
    cJSON *row;
    if (action && !my_stricmp(action, "CLEAR") && !name)
        row = metadata("clear");
    else if (action && !my_stricmp(action, "PANEL") && name && strlen(name) <= 40 &&
             args && *args && strlen(args) <= 256) {
        row = metadata("panel");
        cJSON_AddStringToObject(row, "title", name);
        cJSON_AddStringToObject(row, "value", args);
    } else if (action && !my_stricmp(action, "COMMAND") && web_alias_name(name)) {
        char *key = next_arg(args, &args);
        if (!key || strlen(key) != 1 || !strchr("-123456789", *key) ||
            !args || !*args || strlen(args) > 128)
            goto usage;
        row = metadata("command");
        cJSON_AddStringToObject(row, "name", name);
        cJSON_AddStringToObject(row, "key", key);
        cJSON_AddStringToObject(row, "description", args);
    } else if (action && !my_stricmp(action, "STATUS") && name) {
        const char *tones[] = { "info", "ok", "warn", "error", NULL };
        const char *tone = option(name, tones);
        if (!strcmp(name, "-") && (!args || !*args)) {
            row = metadata("status");
            cJSON_AddBoolToObject(row, "clear", 1);
        } else if (tone && args && *args && strlen(args) <= 64) {
            row = metadata("status");
            cJSON_AddStringToObject(row, "tone", tone);
            cJSON_AddStringToObject(row, "text", args);
        } else
            goto usage;
    } else if (action && !my_stricmp(action, "BADGE") && name &&
               strlen(name) <= 16 && (!args || !*args)) {
        row = metadata("badge");
        if (!strcmp(name, "-"))
            cJSON_AddBoolToObject(row, "clear", 1);
        else
            cJSON_AddStringToObject(row, "text", name);
    } else if (action && (!my_stricmp(action, "CONTEXT") || !my_stricmp(action, "BUTTON")) &&
               web_alias_name(name) && args && *args && strlen(args) <= 64) {
        row = metadata("action");
        cJSON_AddStringToObject(row, "name", name);
        cJSON_AddStringToObject(row, "location", !my_stricmp(action, "CONTEXT") ? "context" : "inline");
        cJSON_AddStringToObject(row, "label", args);
    } else if (action && !my_stricmp(action, "FORM") && web_alias_name(name)) {
        const char *types[] = { "text", "number", "choice", NULL };
        const char *type = option(next_arg(args, &args), types);
        const char *choices = NULL;
        if (!type)
            goto usage;
        if (!strcmp(type, "choice")) {
            choices = next_arg(args, &args);
            if (!choices || strlen(choices) > 263)
                goto usage;
        }
        if (!args || !*args || strlen(args) > 64)
            goto usage;
        row = metadata("form");
        cJSON_AddStringToObject(row, "name", name);
        cJSON_AddStringToObject(row, "type", type);
        cJSON_AddStringToObject(row, "label", args);
        if (choices)
            cJSON_AddStringToObject(row, "choices", choices);
    } else {
usage:
        my_error("Usage: /WEBUI COMMAND, PANEL, STATUS, BADGE, CONTEXT, BUTTON, FORM or CLEAR");
        return;
    }
    write_record(row);
    cJSON_Delete(row);
}

/* Same path as add_to_screen() in dumb mode. Build the record before calling
 * WINDOW because hooks can recursively print and reuse EPIC5's static buffer.
 * Only stock chat output carries metadata, never lookalike lines from scripts. */
void web_display(const char *text, const char *nick, const char *message)
{
    const char *target = get_who_from();
    int level = get_who_level();
    cJSON *row = cJSON_CreateObject();

    if (web_multiple) {
        /* The startup file runs before EPIC5 selects a server. Route its
         * output only to the connection that created this interpreter. */
        unsigned id = route_id(from_server);
        if (!id && routes[0].id == 1 && !routes[0].started)
            id = 1;
        cJSON_AddNumberToObject(row, "route", id);
    }
    add_to_lastlog(get_window_refnum(0), text);
    const char *name = level_to_str(level);
    cJSON_AddStringToObject(row, "level", strlen(name) <= 64 ? name : "OTHER");
    cJSON_AddStringToObject(row, "target", target && *target && strlen(target) <= 512 ? target : "*");
    add_text(row, "text", text);
    if (!message && level == LEVEL_OTHER && web_current_lookup.type) {
        char id[24];
        snprintf(id, sizeof id, "%llu", web_current_lookup.id);
        cJSON *lookup = cJSON_AddObjectToObject(row, "lookup");
        cJSON_AddStringToObject(lookup, "type", web_current_lookup.type);
        cJSON_AddStringToObject(lookup, "id", id);
    }
    if (message) {
        const char *kind = level == LEVEL_ACTION ? "action" :
                           level == LEVEL_NOTICE ? "notice" : "message";
        cJSON_AddStringToObject(row, "kind", kind);
        const char *sender = nick ? nick : get_server_nickname(from_server);
        cJSON_AddStringToObject(row, "nick", strlen(sender) <= 255 ? sender : "");
        add_text(row, "message", message);
        cJSON_AddBoolToObject(row, "self", !nick);
    }

    if (privileged_output || do_hook(WINDOW_LIST, "%u %s", get_window_user_refnum(0), text))
        write_record(row);
    cJSON_Delete(row);
}

/* Keep put_it()'s display and logging semantics at the few stock chat sites.
 * nick == NULL denotes messages originating from this EPIC5 process. */
void web_chat(const char *nick, const char *message, const char *format, ...)
{
    char text[BIG_BUFFER_SIZE * 10 + 1];
    va_list args;

    if (!get_window_display())
        return;
    va_start(args, format);
    vsnprintf(text, sizeof text, format, args);
    va_end(args);
    if (!dumb_mode || !window_is_valid(0)) {
        put_echo(text);
        return;
    }
    add_to_log(0, irclog_fp, -1, text, 0, NULL);
    web_display(text, nick, message);
}
