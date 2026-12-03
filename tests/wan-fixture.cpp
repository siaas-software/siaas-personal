// Links the pinned AVI writer and GGML dispatch only. No generator is linked.
#include "../scripts/wan-worker/limits.hpp"
#include "ggml-backend-impl.h"
#include "media_io.h"
#include <chrono>
#include <cerrno>
#include <unistd.h>
#include <fcntl.h>
#include <csignal>
#include <thread>
#include <string>
#include <vector>

void ggml_abort(const char*, int, const char*, ...) { std::abort(); }

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    std::string mode(argv[1]);
    if (mode == "single") wan::charge((512ULL << 20) + 1);
    else if (mode == "overflow") wan::charge(UINT64_MAX);
    else if (mode == "recycle") {
        for (int i = 0; i < 12; ++i) {
            wan::charge(512ULL << 20);
            wan::release(512ULL << 20);
        }
    } else if (mode == "exact" || mode == "concurrent") {
        std::vector<std::thread> threads;
        for (int i = 0; i < (mode == "exact" ? 12 : 13); ++i)
            threads.emplace_back([] { wan::charge(128ULL << 20); });
        for (auto &t : threads) t.join();
    } else if (mode == "size") wan::require_output_size((4U << 20) + 1);
    else if (mode == "log-limit") {
        std::string log(70000, 'x');
        std::fwrite(log.data(), 1, log.size(), stderr);
    } else if (mode == "fork") {
        if (fork() < 0 && errno == EPERM) return 77;
        return 2;
    } else if (mode == "file-quota") {
        std::signal(SIGXFSZ, SIG_IGN);
        int fd = open("result.avi", O_CREAT | O_WRONLY, 0600);
        if (fd >= 0 && ftruncate(fd, (4LL << 20) + 1) < 0 && errno == EFBIG) return 78;
        return 2;
    } else if (mode == "wait") {
        FILE *marker = std::fopen("started", "w");
        if (!marker) return 2;
        std::fprintf(marker, "%d", int(getpid()));
        std::fclose(marker);
        std::this_thread::sleep_for(std::chrono::seconds(120));
    }
    else if (mode == "memory") {
        // Reserve virtual address space without touching five GiB of pages.
        auto *p = std::malloc(5ULL << 30);
        if (!p) return 75;
        std::free(p);
    } else if (mode == "frames" || mode == "count" || mode == "foreign-output") {
        std::vector<uint8_t> pixels(5 * 256 * 256 * 3);
        sd_image_t frames[5]{};
        for (unsigned i = 0; i < 5; ++i) {
            auto *p = pixels.data() + i * 256 * 256 * 3;
            frames[i] = {256, 256, 3, p};
            for (unsigned j = 0; j < 256 * 256 * 3; ++j) p[j] = (j / 32 + 23 * i) % 256;
        }
        return create_video_from_sd_images(mode == "foreign-output" ? "other.avi" : "result.avi",
            frames, mode == "count" ? 4 : 5, 4, 80, nullptr, "");
    } else {
        const auto sep = mode.find('/');
        if (sep == std::string::npos) return 2;
        ggml_backend backend{};
        backend.context = argv[1] + sep + 1;
        backend.iface.get_name = [](ggml_backend_t b) { return static_cast<const char*>(b->context); };
        backend.iface.graph_compute = [](ggml_backend_t, ggml_cgraph*) { return GGML_STATUS_SUCCESS; };
        backend.iface.graph_plan_compute = [](ggml_backend_t, ggml_backend_graph_plan_t) { return GGML_STATUS_SUCCESS; };
        if (mode.substr(0, sep) == "graph") return ggml_backend_graph_compute_async(&backend, nullptr);
        if (mode.substr(0, sep) == "plan") return ggml_backend_graph_plan_compute(&backend, nullptr);
        return 2;
    }
    return 0;
}
