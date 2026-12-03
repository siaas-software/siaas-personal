"""Generate video-only source overlays in a NEW directory; never edit an image build."""
from hashlib import sha256
from pathlib import Path
import argparse
import json

PINS = {
    "ggml/src/ggml-vulkan/ggml-vulkan.cpp": "d7a3e9c8a3b64ed513e7d9d983cfdd71a58f4d9f2190eed9e7f1ad48c0fc345f",
    "ggml/src/ggml-backend.cpp": "507577061d22e673a4f002bb215c65aa9c63b88a4e6d1586f52c74ca0b98fa07",
    "examples/common/media_io.cpp": "e76afa7f4bf48324f2f4e473e0ba846a6210b59df360824e5ac5fb191282f05a",
    "examples/cli/main.cpp": "8b3cf375394447a7e8970482994f7ca5891aacdca8350148ad2af46ef0b0c56e",
}


def once(code, old, new):
    if code.count(old) != 1:
        raise ValueError(f"Unexpected upstream call site: {old}")
    return code.replace(old, new)


def guard(name, code):
    if name == "ggml-vulkan.cpp":
        code = once(code, "struct vk_buffer_struct {", "struct vk_buffer_struct {\n    uint64_t charged_bytes = 0;")
        for size in ["size", "mem_req.size"]:
            call = f"buf->device_memory = device->device.allocateMemory({{ {size},"
            line, = [line for line in code.splitlines() if call in line]
            indent = line[:len(line) - len(line.lstrip())]
            code = once(code, line, indent + f"wan::charge({size});\n" + line + "\n" + indent + f"buf->charged_bytes = {size};")
        free = "device->device.freeMemory(device_memory);"
        code = once(code, free, free + "\n        wan::release(charged_bytes);")
        return once(code, "device->device.freeMemory(buf->device_memory);", "std::_Exit(72);")
    if name == "ggml-backend.cpp":
        for method in ["graph_compute", "graph_plan_compute"]:
            call = f"    return backend->iface.{method}(backend,"
            code = once(code, call, "    wan::require_device(ggml_backend_name(backend));\n" + call)
        call = "    buffer->usage = usage;"
        return once(code, call, """    if (usage == GGML_BACKEND_BUFFER_USAGE_WEIGHTS && !ggml_backend_buffer_is_multi_buffer(buffer)) {
        wan::require_device(ggml_backend_buffer_name(buffer));
    }
""" + call)
    if name == "media_io.cpp":
        call = "    std::vector<uint8_t> video_data = create_video_from_sd_images_to_vector("
        code = once(code, call, """    if (path != "result.avi" || !images || num_images != 5 || fps != 4 || audio || !parameters.empty()) std::_Exit(73);
    for (int i = 0; i < num_images; ++i) {
        if (!images[i].data || images[i].width != 256 || images[i].height != 256 || images[i].channel != 3) std::_Exit(73);
    }
""" + call)
        call = "    if (!write_binary_file_bytes(filename, video_data))"
        return once(code, call, "    wan::require_output_size(video_data.size());\n" + call)
    # No generic sd-cli switches, preview writer, audio, image or sequence fallback.
    call = "    parse_args(argc, argv, cli_params, ctx_params, gen_params);"
    args = json.loads(Path(__file__).with_name("profile.json").read_text())["args"]
    literal = ", ".join(json.dumps(arg) for arg in ["wan-worker"] + args)
    code = once(code, call, f"""    if (argc != 2 || std::strcmp(argv[1], "--bounded-wan-job") != 0) return 74;
    const char* fixed[] = {{{literal}}};
    parse_args(sizeof(fixed) / sizeof(*fixed), fixed, cli_params, ctx_params, gen_params);""")
    call = "    if (results == nullptr || num_results <= 0) {"
    return once(code, call, "    if (cli_params.mode != VID_GEN || generated_audio || num_results != 5) return false;\n" + call)


def generate(sd, ggml, dest):
    outputs = {}
    for rel, digest in PINS.items():
        path = ggml / rel[5:] if rel.startswith("ggml/") else sd / rel
        data = path.read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"Source digest mismatch: {rel}")
        prefix = "../" * (len(Path(rel).parts) - 1)
        outputs[rel] = f'#include "{prefix}wan-limits.hpp"\n' + guard(path.name, data.decode())
    dest.mkdir(parents=True, exist_ok=False)
    for rel, code in outputs.items():
        path = dest / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(code.encode())
    (dest / "wan-limits.hpp").write_bytes(Path(__file__).with_name("limits.hpp").read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["sd", "ggml", "dest"]:
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    generate(args.sd, args.ggml, args.dest)
