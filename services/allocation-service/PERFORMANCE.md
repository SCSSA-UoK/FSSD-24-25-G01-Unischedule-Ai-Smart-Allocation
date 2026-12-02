# Measured fixture performance

Measured 3 December 2026 at 01:47:55 (Asia/Colombo), using the actual checked-in [raw samples](benchmarks/fixture-benchmark.json). Regenerate from this directory with `npm.cmd run benchmark`; timings will change with hardware and background activity.

The run used Node v26.13.0 on win32 x64, Intel(R) Core(TM) 7 240H (16 logical CPUs). All seven fixtures were supplied identically to three strategies, with 3 warmups and 20 sequential measured repetitions per case. Limits were 50 candidates, 10000 ms search budget, two allowed displaced lectures and a 500-state bound for multi-step search.

Timing includes fixture-client copies, validated input preparation and local candidate generation. It excludes initial fixture loading, client construction, HTTP, MongoDB, UI rendering and Platform validation. There were zero validation calls. Every returned candidate stayed pending.

| Fixture | Strategy | Runs finding candidates | Candidates per run | Truncated runs | p50 ms | p95 ms |
|---|---|---|---|---|---|---|
| direct-room | direct | 20/20 | 1 | 0 | 0.2847 | 0.5999 |
| direct-room | single-displacement | 0/20 | 0 | 0 | 0.2382 | 0.8480 |
| direct-room | multi-step | 20/20 | 1 | 0 | 0.3171 | 0.4271 |
| equipment-failure | direct | 20/20 | 1 | 0 | 0.1611 | 0.2615 |
| equipment-failure | single-displacement | 0/20 | 0 | 0 | 0.1279 | 0.2130 |
| equipment-failure | multi-step | 20/20 | 1 | 0 | 0.1885 | 0.3074 |
| multiple-options | direct | 20/20 | 2 | 0 | 0.1189 | 0.1441 |
| multiple-options | single-displacement | 0/20 | 0 | 0 | 0.2273 | 0.4155 |
| multiple-options | multi-step | 20/20 | 2 | 0 | 0.2610 | 0.5079 |
| no-solution | direct | 0/20 | 0 | 0 | 0.2203 | 0.2485 |
| no-solution | single-displacement | 0/20 | 0 | 0 | 0.3268 | 0.6914 |
| no-solution | multi-step | 0/20 | 0 | 0 | 0.2652 | 0.5317 |
| single-relocation | direct | 0/20 | 0 | 0 | 0.0989 | 0.3260 |
| single-relocation | single-displacement | 20/20 | 1 | 0 | 0.4420 | 0.7047 |
| single-relocation | multi-step | 20/20 | 1 | 0 | 0.3138 | 0.3800 |
| single-swap | direct | 0/20 | 0 | 0 | 0.0711 | 0.1248 |
| single-swap | single-displacement | 20/20 | 1 | 0 | 0.2204 | 0.4463 |
| single-swap | multi-step | 20/20 | 1 | 0 | 0.3081 | 0.4674 |
| two-displacement | direct | 0/20 | 0 | 0 | 0.1117 | 0.1495 |
| two-displacement | single-displacement | 0/20 | 0 | 0 | 0.3891 | 0.7278 |
| two-displacement | multi-step | 20/20 | 1 | 0 | 0.4533 | 0.5822 |

The two-displacement fixture has no direct or single-displacement plan, while bounded search finds the complete three-move chain. The multiple-options fixture produces two direct alternatives for real comparison. These are search-scope observations on small fictional cases, not proof of authoritative scheduling validity, a global optimum, campus utilization or applied recovery.

Percentiles use the nearest-rank method. The fixtures contain only a few rooms/sessions, and sub-millisecond samples are particularly sensitive to runtime warmup, timer resolution and other processes. This is a reproducible functional benchmark, not a production latency promise or a large-scale load study. For stored HTTP operation latency and outcomes, use `/allocation/analytics` with persistence enabled; that timing boundary differs from this benchmark.
