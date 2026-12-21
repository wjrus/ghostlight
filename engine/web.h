#ifndef EPIC_WEB_H
#define EPIC_WEB_H

extern int web_hide_channel;
extern const char *web_relay_port;
int web_init(void);
size_t web_prefix(const char *text, size_t limit);
int web_message_fits(const char *command, const char *target, const char *message);
void web_input(char *line, size_t length);
void web_whois_sent(const char *line);
const char *web_whois_target(int numeric, const char *nick);
void web_display(const char *text, const char *nick, const char *message);
void web_chat(const char *nick, const char *message, const char *format, ...) __A(3);

#endif
