# llama tuning: Apple M3 Max, 64 GB

Model `Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf` (32.8 GB), llama.cpp 441c2309d1.
Workload per task: 5000 prefill + 1800 generated tokens.

- Prefill at 8k depth: **852 tok/s** (flash attention on, ubatch 512)
- Generation at 16k depth: **27.2 tok/s** (KV cache f16; without speculative decoding)
- Estimated: **72 s per task** of model time

```
llama-server -m Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf --jinja -c 131072 -np 1 -ngl 99 -fa on -ub 512 -b 2048 -ot per_layer_token_embd=CPU --port 8007
```

Add your speculative-decoding flags (e.g. `--spec-type draft-mtp`) on top: llama-bench cannot measure them.

| test | fa | ub | kv | depth | tok/s |
|---|---|---|---|---|---|
| pp2048 | on | 512 | f16 | 8192 | 851.8 ± 51.7 |
| pp2048 | off | 512 | f16 | 8192 | 729.3 ± 12.2 |
| pp2048 | on | 1024 | f16 | 8192 | 781.3 ± 2.2 |
| pp2048 | off | 1024 | f16 | 8192 | 756.5 ± 14.9 |
| pp2048 | on | 2048 | f16 | 8192 | 771.4 ± 3.1 |
| pp2048 | off | 2048 | f16 | 8192 | 712.0 ± 21.9 |
| tg128 | on | 512 | f16 | 0 | 45.0 ± 1.1 |
| tg128 | on | 512 | f16 | 16384 | 27.2 ± 1.1 |
| tg128 | on | 512 | q8_0 | 0 | 26.2 ± 2.5 |
| tg128 | on | 512 | q8_0 | 16384 | 23.9 ± 1.1 |
