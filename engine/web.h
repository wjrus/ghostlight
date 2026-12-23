#ifndef GHOSTLIGHT_WEB_H
#define GHOSTLIGHT_WEB_H

extern int web_hide_channel;
extern const char *web_relay_port;
int web_init(void);
size_t web_prefix(const char *text, size_t limit);
int web_message_fits(const char *command, const char *target, const char *message);
extern int web_multiple;
extern int web_member;
int web_member_sandbox(void);
int web_member_stat(const char *path, struct stat *info);
void web_member_progress(void);
int web_new_server(const char *host, int port, const char *nick);
void web_remove_server(int server);
int web_can_connect(int server);
int web_relay_hello(int server, int fd);
const char *web_username(int server);
void web_action(char *text);
void web_cancel_processes(int server);
void web_cancel_timers(int server, int window);
void web_reap_servers(void);
void web_received(int server);
void web_input(char *line, size_t length);
struct web_lookup {
    const char *type;
    unsigned long long id;
};
extern struct web_lookup web_current_lookup;
void web_lookup_sent(const char *line);
const char *web_lookup_target(int numeric, const char *nick);
void web_flush_symbols(void);
void web_flush_hooks(void);
int web_alias_name(const char *name);
void web_names(const char *type, const char **names, size_t count);
void web_hooks(const char **names, const size_t *counts, size_t count);
const char *web_script_name(const char *path);
int web_load_error(const char *issue);
void web_loaded(const char *name, const char *digest, int errors, int line, const char *issue);
BUILT_IN_COMMAND(webui);
void web_display(const char *text, const char *nick, const char *message);
void web_chat(const char *nick, const char *message, const char *format, ...) __A(3);

#endif
