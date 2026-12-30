#ifndef BS_DRACO_SYS_TIME_H
#define BS_DRACO_SYS_TIME_H
struct timeval { long tv_sec; long tv_usec; };
struct timezone { int tz_minuteswest; int tz_dsttime; };
#ifdef __cplusplus
extern "C" {
#endif
int gettimeofday(struct timeval *, struct timezone *);
#ifdef __cplusplus
}
#endif
#endif
