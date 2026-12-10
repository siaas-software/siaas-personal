// Fixed, model-free entry point for the Windows video readiness binary.
// The desktop has no profile for this executable.
#include <windows.h>
#include <chrono>
#include <fstream>
#include <thread>
#include "ggml-vulkan.h"
#include "ggml-backend.h"
#include <vulkan/vulkan_core.h>

// GGML's generic GPU category also covers some software Vulkan implementations.
// Query the physical type through the system loader before initializing GGML.
static bool wan_physical_adapter() {
    HMODULE loader = LoadLibraryExW(L"vulkan-1.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!loader) return false;
    auto get = reinterpret_cast<PFN_vkGetInstanceProcAddr>(GetProcAddress(loader, "vkGetInstanceProcAddr"));
    if (!get) return false;
    auto create = reinterpret_cast<PFN_vkCreateInstance>(get(nullptr, "vkCreateInstance"));
    VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
    app.apiVersion = VK_API_VERSION_1_2;
    VkInstanceCreateInfo ci{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
    ci.pApplicationInfo = &app;
    VkInstance instance{};
    if (!create || create(&ci, nullptr, &instance) != VK_SUCCESS) return false;
    auto enumerate = reinterpret_cast<PFN_vkEnumeratePhysicalDevices>(get(instance,"vkEnumeratePhysicalDevices"));
    auto properties = reinterpret_cast<PFN_vkGetPhysicalDeviceProperties>(get(instance,"vkGetPhysicalDeviceProperties"));
    auto destroy = reinterpret_cast<PFN_vkDestroyInstance>(get(instance,"vkDestroyInstance"));
    if (!enumerate || !properties || !destroy) return false;
    uint32_t count = 0;
    VkPhysicalDevice gpu{};
    VkPhysicalDeviceProperties props{};
    const bool single = enumerate(instance,&count,nullptr) == VK_SUCCESS && count == 1 &&
        enumerate(instance,&count,&gpu) == VK_SUCCESS && count == 1;
    if (single) properties(gpu,&props);
    destroy(instance,nullptr);
    // Keep the system loader mapped until process exit.
    if (!single || (props.deviceType != VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU &&
                    props.deviceType != VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU)) return false;
    std::printf("vendor=%u device=%u driver=%u api=%u driverPrivateBound=UNVERIFIED\n",
                props.vendorID,props.deviceID,props.driverVersion,props.apiVersion);
    return true;
}

static int wan_readiness(int argc, const char **argv) {
    if (argc != 2) return 74;
    const std::string mode(argv[1]);
    if (mode == "--fixture-single") wan::charge((512ULL << 20) + 1);
    else if (mode == "--fixture-total") {
        for (int i = 0; i < 4; ++i) wan::charge(512ULL << 20);
    } else if (mode == "--fixture-reuse") {
        for (int i = 0; i < 6; ++i) { wan::charge(512ULL << 20); wan::release(512ULL << 20); }
    } else if (mode == "--fixture-output-limit") wan::require_output_size((4U << 20) + 1);
    else if (mode == "--fixture-foreign") wan::require_device("CPU");
    else if (mode == "--fixture-wait") {
        std::ofstream marker("started"); marker << GetCurrentProcessId(); marker.close();
        std::this_thread::sleep_for(std::chrono::seconds(60));
    } else if (mode == "--fixture-frames") {
        std::vector<uint8_t> pixels(5 * 256 * 256 * 3);
        sd_image_t frames[5]{};
        for (unsigned i = 0; i < 5; ++i) {
            auto *p = pixels.data() + i * 256 * 256 * 3;
            frames[i] = {256,256,3,p};
            for (unsigned j = 0; j < 256 * 256 * 3; ++j) p[j] = (j / 32 + 23 * i) % 256;
        }
        return create_video_from_sd_images("result.avi",frames,5,4,80,nullptr,"");
    } else if (mode == "--fixture-device") {
        // Only a Vulkan backend may service this small device-buffer request.
        if (!wan_physical_adapter() || ggml_backend_vk_get_device_count() != 1) return 75;
        auto backend = ggml_backend_vk_init(0);
        if (!backend) return 75;
        wan::require_device(ggml_backend_name(backend));
        auto type = ggml_backend_dev_type(ggml_backend_get_device(backend));
        if (type != GGML_BACKEND_DEVICE_TYPE_GPU && type != GGML_BACKEND_DEVICE_TYPE_IGPU) return 75;
        auto before = wan::outstanding().load();
        auto buffer = ggml_backend_alloc_buffer(backend,65536);
        if (!buffer || wan::outstanding().load() < before + 65536) return 75;
        ggml_backend_buffer_free(buffer);
        if (wan::outstanding().load() != before) return 75;
        ggml_backend_free(backend);
    } else return 74;  // Includes --bounded-wan-job and all generic sd-cli arguments.
    return 0;
}
