/* Public EPIC5 workers share a container and Unix identity. Confine each
 * child after connecting to its one relay, before evaluating any script.
 * The private owner never enters this sandbox. */
#define _GNU_SOURCE
#include <sys/stat.h>
#include <unistd.h>

#if defined(__linux__) && (defined(__aarch64__) || defined(__x86_64__))
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <time.h>

#define STOCK_SCRIPTS "/opt/epic/share/epic5/script"

static int allow_library(int rules, const char *path)
{
    int fd = open(path, O_PATH | O_DIRECTORY | O_CLOEXEC);
    if (fd < 0)
        return 0;
    struct landlock_path_beneath_attr rule = {
        .parent_fd = fd,
        .allowed_access = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR
    };
    int ok = syscall(SYS_landlock_add_rule, rules, LANDLOCK_RULE_PATH_BENEATH, &rule, 0) == 0;
    close(fd);
    return ok;
}

/* Path-based stat/access are outside Landlock's policy. The loader needs
 * file sizes, so require a permitted read first and use descriptor-only
 * fstat. libc's fstat may otherwise delegate to the path-based fstatat. */
int web_member_stat(const char *path, struct stat *info)
{
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW);
    if (fd < 0)
        return -1;
    int result = syscall(SYS_fstat, fd, info);
    close(fd);
    return result;
}

static int restrict_files(void)
{
    /* Require ABI 3 for TRUNCATE. Landlock protects opens inside the two
     * trees even after a live script is atomically replaced by the runner. */
    if (syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION) < 3)
        return 0;
    struct landlock_ruleset_attr policy = {
        .handled_access_fs =
            LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_WRITE_FILE |
            LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR |
            LANDLOCK_ACCESS_FS_REMOVE_DIR | LANDLOCK_ACCESS_FS_REMOVE_FILE |
            LANDLOCK_ACCESS_FS_MAKE_CHAR | LANDLOCK_ACCESS_FS_MAKE_DIR |
            LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_MAKE_SOCK |
            LANDLOCK_ACCESS_FS_MAKE_FIFO | LANDLOCK_ACCESS_FS_MAKE_BLOCK |
            LANDLOCK_ACCESS_FS_MAKE_SYM | LANDLOCK_ACCESS_FS_REFER |
            LANDLOCK_ACCESS_FS_TRUNCATE
    };
    int rules = syscall(SYS_landlock_create_ruleset, &policy, sizeof policy, 0);
    if (rules < 0)
        return 0;
    /* The supervisor creates a private cwd containing startup and scripts/. */
    int ok = allow_library(rules, ".") && allow_library(rules, STOCK_SCRIPTS) &&
             syscall(SYS_landlock_restrict_self, rules, 0) == 0;
    close(rules);
    return ok;
}

/* Stop CPU loops without imposing a lifetime on idle persistent clients.
 * Four samples delimit three seconds of CPU. No script can replace this
 * timer or its handler once the syscall filter is active. */
static volatile sig_atomic_t stalled;

void web_member_progress(void)
{
    stalled = 0;
}

static void cpu_sample(int sig)
{
    static volatile sig_atomic_t times[3];
    static volatile sig_atomic_t cursor;
    struct timespec now;
    (void)sig;
    if (clock_gettime(CLOCK_MONOTONIC, &now) < 0)
        _exit(1);
    /* Also cap a single unbroken command when many busy interpreters
     * compete for the public runner's CPU quota. */
    if (++stalled >= 4 || (times[cursor] && now.tv_sec - times[cursor] < 10))
        _exit(1);
    times[cursor] = now.tv_sec;
    cursor = (cursor + 1) % 3;
}

static int limit(int resource, rlim_t max)
{
    struct rlimit value = { max, max };
    return setrlimit(resource, &value) == 0;
}

static int budgets(void)
{
    struct sigaction handler = { .sa_handler = cpu_sample, .sa_flags = SA_RESTART };
    struct itimerval interval = { .it_interval.tv_sec = 1, .it_value.tv_sec = 1 };
    sigset_t signals;
    sigemptyset(&handler.sa_mask);
    sigemptyset(&signals);
    sigaddset(&signals, SIGPROF);
    return limit(RLIMIT_CORE, 0) && limit(RLIMIT_FSIZE, 0) && limit(RLIMIT_NOFILE, 64) &&
           limit(RLIMIT_AS, 48 * 1024 * 1024) && limit(RLIMIT_DATA, 12 * 1024 * 1024) &&
           sigaction(SIGPROF, &handler, NULL) == 0 &&
           sigprocmask(SIG_UNBLOCK, &signals, NULL) == 0 &&
           setitimer(ITIMER_PROF, &interval, NULL) == 0;
}

#ifdef __aarch64__
#define MEMBER_ARCH AUDIT_ARCH_AARCH64
#else
#define MEMBER_ARCH AUDIT_ARCH_X86_64
#endif
#define WHEN(call, result) \
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##call, 0, 1), BPF_STMT(BPF_RET | BPF_K, result)
#define ALLOW(call) WHEN(call, SECCOMP_RET_ALLOW)
#define CHECK_FLAGS(call, mask) \
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##call, 0, 4), \
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[2])), \
    BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, mask, 0, 1), \
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM), \
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)

static int restrict_calls(void)
{
    /* Only the existing stream descriptors, read-only scripts, interpreter
     * memory and event loop are needed. No socket creation, connections,
     * execution, signalling, filesystem mutations or new IPC endpoints. */
    struct sock_filter filter[] = {
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, MEMBER_ARCH, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
        ALLOW(read), ALLOW(write), ALLOW(writev), ALLOW(close), ALLOW(lseek),
        ALLOW(recvfrom), ALLOW(sendto), ALLOW(shutdown),
        ALLOW(getdents64), ALLOW(getcwd), ALLOW(fstat),
        /* realpath() checks every component. The permitted trees have no
         * symlinks. Return "not a symlink" without revealing procfs links. */
        WHEN(readlinkat, SECCOMP_RET_ERRNO | EINVAL),
#ifdef __x86_64__
        WHEN(readlink, SECCOMP_RET_ERRNO | EINVAL),
        ALLOW(poll), ALLOW(select),
#endif
        ALLOW(ppoll), ALLOW(pselect6), ALLOW(epoll_pwait), ALLOW(epoll_ctl),
        ALLOW(brk), ALLOW(munmap), ALLOW(mremap), ALLOW(madvise),
        ALLOW(clock_gettime), ALLOW(gettimeofday), ALLOW(clock_nanosleep),
        ALLOW(getpid), ALLOW(getuid), ALLOW(geteuid), ALLOW(getrandom),
        ALLOW(futex), ALLOW(rt_sigreturn), ALLOW(wait4), ALLOW(exit_group), ALLOW(exit),
        /* O_PATH would bypass Landlock's read check. Only permit read-only
         * opens and non-executable mappings. Flags are in the low 32 bits
         * of argument 2 on both supported little-endian platforms. */
        CHECK_FLAGS(openat, O_PATH | O_CREAT | O_TRUNC | O_ACCMODE),
        CHECK_FLAGS(mmap, PROT_EXEC),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)
    };
    struct sock_fprog program = {
        .len = sizeof filter / sizeof *filter,
        .filter = filter
    };
    return prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program) == 0;
}

int web_member_sandbox(void)
{
    /* The runner's startup probe exercises the same restrictions and the
     * same read path as a real interpreter before advertising support. */
    struct stat info;
    return prctl(PR_SET_NO_NEW_PRIVS, 1L, 0L, 0L, 0L) == 0 &&
           prctl(PR_SET_DUMPABLE, 0L) == 0 && restrict_files() &&
           budgets() && restrict_calls() &&
           web_member_stat(STOCK_SCRIPTS "/builtins", &info) == 0 && S_ISREG(info.st_mode);
}
#else
void web_member_progress(void)
{
}

int web_member_stat(const char *path, struct stat *info)
{
    return -1;
}

int web_member_sandbox(void)
{
    return 0;
}
#endif
