// VoiceLink CPU worker. One model per process, one request per UTF-8 line.
// stdout contains length-prefixed 24 kHz mono PCM. ggml logs go to stderr.
#include "qwen.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

int main(int argc, char **argv) {
    if (argc != 2) return 2;
#if defined(_WIN32) && defined(__GNUC__)
    if (!std::strcmp(argv[1], "check")) return (__builtin_cpu_supports("avx2") && __builtin_cpu_supports("f16c") && __builtin_cpu_supports("fma")) ? 0 : 3;
#endif
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    const bool fil = std::strcmp(argv[1], "fil") == 0;
    qt_init_params init;
    qt_init_default_params(&init);
    init.talker_path = fil ? "noesis-fil-Q4_0.gguf" : "qwen-talker-0.6b-customvoice-Q4_K_M.gguf";
    init.codec_path = "qwen-tokenizer-12hz-Q8_0.gguf";
    init.device = "CPU";
    init.codec_chunk_sec = 20;
    qt_context *ctx = qt_init(&init);
    if (!ctx) { std::fprintf(stderr, "%s\n", qt_last_error()); return 1; }
    std::string line;
    while (std::getline(std::cin, line)) {
        const auto split = line.find('\t');
        if (split == std::string::npos || line.size() > 360) break;
        const auto voice = line.substr(0, split);
        qt_tts_params p;
        qt_tts_default_params(&p);
        p.text = line.c_str() + split + 1;
        p.lang = fil ? "auto" : "English";
        p.speaker = fil ? nullptr : voice.c_str();
        p.seed = 42;
        p.max_new_tokens = fil ? 75 : 250;
        qt_audio audio = {};
        if (qt_synthesize(ctx, &p, &audio) != QT_STATUS_OK || audio.sample_rate != 24000 || audio.n_samples <= 0) {
            qt_audio_free(&audio);
            qt_free(ctx);
            return 1;
        }
        std::vector<int16_t> pcm(audio.n_samples);
        for (size_t i = 0; i < pcm.size(); i++)
            pcm[i] = int16_t(std::lround(std::clamp(audio.samples[i], -1.0f, 1.0f) * 32767.f));
        qt_audio_free(&audio);
        const uint32_t size = uint32_t(pcm.size() * 2);
        if (std::fwrite(&size, 4, 1, stdout) != 1 ||
            std::fwrite(pcm.data(), 1, size, stdout) != size || std::fflush(stdout)) break;
    }
    qt_free(ctx);
    return 0;
}
