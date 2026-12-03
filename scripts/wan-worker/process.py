"""Install inherited single-process and file-size limits after the Media Engine's setpriv/prlimit."""
import ctypes
import errno
import os
import platform
import resource
import sys

if platform.machine() != "x86_64" or sys.platform != "linux" or os.getppid() != int(sys.argv[1]):
    sys.exit(76)
sc = ctypes.CDLL("libseccomp.so.2")


class Comparison(ctypes.Structure):
    _fields_ = [("arg", ctypes.c_uint), ("op", ctypes.c_uint),
                ("mask", ctypes.c_uint64), ("value", ctypes.c_uint64)]


sc.seccomp_init.argtypes = [ctypes.c_uint32]
sc.seccomp_init.restype = ctypes.c_void_p
sc.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
sc.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int,
                                      ctypes.c_uint, ctypes.POINTER(Comparison)]
sc.seccomp_load.argtypes = [ctypes.c_void_p]
sc.seccomp_release.argtypes = [ctypes.c_void_p]
ctx = sc.seccomp_init(0x7fff0000)  # SCMP_ACT_ALLOW
if not ctx:
    sys.exit(76)
try:
    # Permit thread creation. Return ENOSYS for clone3 so libc uses the
    # inspectable clone flags. All other process creation fails before dispatch.
    thread = Comparison(0, 7, 0x10000, 0)  # masked equality on CLONE_THREAD
    for name, error in [(b"fork", errno.EPERM), (b"vfork", errno.EPERM),
                        (b"clone", errno.EPERM), (b"clone3", errno.ENOSYS)]:
        nr = sc.seccomp_syscall_resolve_name(name)
        conditional = name == b"clone"
        if nr < 0 or sc.seccomp_rule_add_array(ctx, 0x50000 | error, nr, int(conditional),
                                             ctypes.byref(thread) if conditional else None) != 0:
            sys.exit(76)
    if sc.seccomp_load(ctx) != 0:
        sys.exit(76)
finally:
    sc.seccomp_release(ctx)
resource.setrlimit(resource.RLIMIT_FSIZE, (4 << 20, 4 << 20))
os.execv(sys.argv[2], sys.argv[2:])
