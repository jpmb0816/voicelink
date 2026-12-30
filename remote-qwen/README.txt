VoiceLink Qwen Server for Windows 10/11 x64

1. Extract the entire ZIP to a local folder, preferably on an SSD.
2. Double-click Start.cmd. No Python, Node installation, GPU or administrator account is required.
3. If Windows Firewall asks, allow access on your trusted private network only.
4. Leave the window open. Copy the whole line starting with VLQ1| for the address reachable from the Pi.
   On home Wi-Fi that will usually be 192.168.1.x. For Tailscale choose the 100.x address.
5. In VoiceLink, open Admin > Remote Qwen. Paste the code and click Test and save.
6. Open TTS > Speech engine > Qwen3-TTS · Remote PC. Choose a voice and press Preview.
   NOESIS is the experimental Tagalog / Taglish voice. Try "Tara, join ka na!" first.

The PC receives text only when remote speech is selected. Its listener uses TCP 8765.
Do not port-forward this service. Use your home LAN or Tailscale. Keep the pairing
code and pairing-private.json private. To rotate the code, stop the server,
delete pairing-private.json and start again. Pair again if the PC address changes.
Only the server creates that file, on first launch. No credentials are in the ZIP.

The CPU loads one model at a time. The first phrase after switching models is slower.
The model stays in memory for 10 minutes after a request. The last 24 clips remain
in RAM until evicted or the server closes. Cancel stops an in-progress request.
Use Ctrl+C to stop the server. Run Start.cmd again after restarting Windows.
If pairing fails check that the Pi can reach this address and port on your private
network. If speech fails, try a shorter phrase and check the PC's available RAM.
No automatic cloud or Pi fallback. You can switch to Edge or Local in VoiceLink.

English uses Qwen3-TTS 0.6B CustomVoice with nine voices, 100 characters / 20 seconds.
Filipino uses the experimental NOESIS 1.7B Austronesian adaptation, 50 characters /
6 seconds. Pronunciation of mixed English and Filipino can vary.

Credits and modifications
VoiceLink worker.cpp and server.js use the qwentts.cpp C API.
https://github.com/ServeurpersoCom/qwentts.cpp commit f7e9ad57e01b2fb6a3f55785d683e09a19cc0153
GGML commit 9b044a1dabb929ba14444fab3fdff5ddebe067ee
Talker context reduced to 512 positions for short phrases. Windows CPU builds
use MinGW GCC 14 with AVX2 and basic x64 variants. See licenses folder.
Qwen Team / Alibaba Qwen3-TTS, Apache 2.0
https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF (CustomVoice Q4_K_M and codec Q8_0)
https://huggingface.co/AMAImedia/NOESIS-Qwen3-TTS-1.7B-Talker-Combo-LLM2-ASR2-BF16
NOESIS / AMAImedia Talker Combo, derived from Qwen3-TTS-1.7B Base, Apache 2.0.
Modified by merging the Austronesian LoRA at scale 0.32 and converting to mixed Q4_0/Q8_0.
Node.js 22.24.0 and dependencies are bundled with their licenses.
