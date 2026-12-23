/* Read the local daemon's complete server list, including indirect links.
 * The RPC socket is privileged. Keep it in the daemon's private data tmpfs
 * and export only the names, never the full RPC result or its addresses.
 */
#include <jansson.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static int names_only(json_t *reply, json_t *names)
{
    json_t *list = json_object_get(json_object_get(reply, "result"), "list");
    if (json_integer_value(json_object_get(reply, "id")) != 1 ||
        json_array_size(list) < 1 || json_array_size(list) > 9)
        return 1;

    size_t i;
    json_t *item;
    json_array_foreach(list, i, item) {
        json_t *name = json_object_get(item, "name");
        json_t *server = json_object_get(item, "server");
        const char *text = json_string_value(name);
        if (!json_is_object(server) || !text || !strchr(text, '.') ||
            json_string_length(name) > 63 ||
            strspn(text, "abcdefghijklmnopqrstuvwxyz0123456789.-") != json_string_length(name))
            return 1;
        /* The local server has no synced field. */
        if (!json_is_false(json_object_get(server, "synced")) && json_array_append(names, name))
            return 1;
    }
    return !json_array_size(names) || json_dumpf(names, stdout, JSON_COMPACT) || fflush(stdout);
}

int main(void)
{
    const struct sockaddr_un addr = { .sun_family = AF_UNIX, .sun_path = "data/friend-rpc.socket" };
    const char request[] = "{\"jsonrpc\":\"2.0\",\"method\":\"server.list\",\"id\":1,\"params\":{}}\n";
    static char line[128 * 1024];

    alarm(2);
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0 || connect(fd, (const struct sockaddr *)&addr, sizeof addr) ||
        write(fd, request, sizeof request - 1) != (ssize_t)(sizeof request - 1))
        return 1;
    FILE *stream = fdopen(fd, "r");
    if (!stream || !fgets(line, sizeof line, stream) || !strchr(line, '\n'))
        return 1;
    fclose(stream);
    json_t *reply = json_loads(line, JSON_REJECT_DUPLICATES, NULL);
    json_t *names = json_array();
    int failed = !reply || !names || names_only(reply, names);
    json_decref(names);
    json_decref(reply);
    return failed;
}
