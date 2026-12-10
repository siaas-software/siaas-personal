#pragma once
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>

namespace wan {
inline std::atomic<std::uint64_t>& outstanding() {
    static std::atomic<std::uint64_t> bytes{0};
    return bytes;
}

inline void charge(std::uint64_t n) {
    constexpr std::uint64_t single = 512ULL << 20;
    constexpr std::uint64_t aggregate = 1536ULL << 20;
    if (n > single) std::_Exit(71);
    auto used = outstanding().load();
    do {
        if (n > aggregate - used) std::_Exit(71);
    } while (!outstanding().compare_exchange_weak(used, used + n));
}

inline void release(std::uint64_t n) {
    if (outstanding().fetch_sub(n) < n) std::_Exit(71);
}

inline void require_device(const char *name) {
    if (!name || std::strcmp(name, "Vulkan0") != 0) std::_Exit(72);
}

inline void require_output_size(std::size_t n) {
    if (n == 0 || n > (4U << 20)) std::_Exit(73);
}
}
