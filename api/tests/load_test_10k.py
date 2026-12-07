"""
Local 10k concurrency & mixed-format benchmark against multi-worker Uvicorn.

Simulates 10,000 requests across all public/API endpoint formats with simulated
unique client IPs via trusted proxy headers (`x-proxy-secret` + `x-forwarded-for`).

Usage:
  python api/tests/load_test_10k.py --total 10000 --concurrency 500
"""
from __future__ import annotations

import argparse
import asyncio
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parents[2]
API_DIR = REPO_ROOT / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from src.config.settings import settings


ROUTES = [
    ("GET", "/api/v1/health/", None),
    ("GET", "/api/v1/practice/meta", None),
    ("GET", "/api/v1/practice/demo?category=kanji&level=N1", None),
    ("GET", "/api/v1/listening/questions?level=N5", None),
    ("GET", "/api/v1/mock-exam/generate?level=N5", None),
]


async def wait_until_ready(base_url: str, timeout: float = 20.0) -> None:
    deadline = time.perf_counter() + timeout
    async with httpx.AsyncClient(timeout=2.0, trust_env=False, follow_redirects=True) as client:
        while time.perf_counter() < deadline:
            try:
                r = await client.get(f"{base_url}/api/v1/health/")
                if r.status_code == 200:
                    return
            except Exception:
                pass
            await asyncio.sleep(0.2)
    raise RuntimeError("Local Uvicorn server failed to become ready in time.")


async def run_benchmark(base_url: str, total: int, concurrency: int) -> dict:
    sem = asyncio.Semaphore(concurrency)
    limits = httpx.Limits(max_connections=concurrency + 50, max_keepalive_connections=min(concurrency, 200))
    latencies: list[float] = []
    status_counts: dict[int, int] = {}
    error_counts: dict[str, int] = {}
    errors = 0

    async with httpx.AsyncClient(base_url=base_url, timeout=15.0, limits=limits, trust_env=False) as client:
        async def _one(i: int) -> None:
            nonlocal errors
            method, path, payload = ROUTES[i % len(ROUTES)]
            ip = f"10.{(i >> 8) % 250}.{i % 250}.{(i % 200) + 1}"
            headers = {
                "x-proxy-secret": settings.proxy_shared_secret,
                "x-forwarded-for": ip,
            }
            async with sem:
                t0 = time.perf_counter()
                try:
                    if method == "GET":
                        resp = await client.get(path, headers=headers)
                    else:
                        resp = await client.post(path, headers=headers, json=payload)
                    ms = (time.perf_counter() - t0) * 1000
                    latencies.append(ms)
                    status_counts[resp.status_code] = status_counts.get(resp.status_code, 0) + 1
                except Exception as exc:
                    errors += 1
                    ename = type(exc).__name__
                    error_counts[ename] = error_counts.get(ename, 0) + 1

        t_start = time.perf_counter()
        await asyncio.gather(*(_one(i) for i in range(total)))
        wall_s = time.perf_counter() - t_start

    latencies.sort()
    p50 = statistics.median(latencies) if latencies else 0.0
    p95 = latencies[min(len(latencies) - 1, int(len(latencies) * 0.95))] if latencies else 0.0
    p99 = latencies[min(len(latencies) - 1, int(len(latencies) * 0.99))] if latencies else 0.0
    return {
        "total": total,
        "concurrency": concurrency,
        "wall_s": wall_s,
        "rps": total / wall_s if wall_s > 0 else 0.0,
        "status_counts": status_counts,
        "errors": errors,
        "error_counts": error_counts,
        "p50_ms": p50,
        "p95_ms": p95,
        "p99_ms": p99,
        "max_ms": latencies[-1] if latencies else 0.0,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--total", type=int, default=10000)
    parser.add_argument("--concurrency", type=int, default=300)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--port", type=int, default=8011)
    parser.add_argument("--target-url", type=str, default=None)
    args = parser.parse_args()

    if args.target_url:
        base_url = args.target_url.rstrip("/")
        asyncio.run(wait_until_ready(base_url, timeout=10.0))
        res = asyncio.run(run_benchmark(base_url, args.total, args.concurrency))
        print(
            f"10k Local Benchmark: total={res['total']} concurrency={res['concurrency']} "
            f"wall={res['wall_s']:.2f}s rps={res['rps']:.1f} req/s "
            f"statuses={res['status_counts']} errors={res['errors']} {res['error_counts']} "
            f"p50={res['p50_ms']:.1f}ms p95={res['p95_ms']:.1f}ms p99={res['p99_ms']:.1f}ms max={res['max_ms']:.1f}ms"
        )
        return

    base_url = f"http://127.0.0.1:{args.port}"
    cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "src.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(args.port),
        "--workers",
        str(args.workers),
        "--backlog",
        "4096",
        "--log-level",
        "warning",
    ]
    proc = subprocess.Popen(cmd, cwd=str(API_DIR))
    try:
        asyncio.run(wait_until_ready(base_url, timeout=30.0))
    except Exception:
        proc.terminate()
        out, err = proc.communicate(timeout=5)
        print("UVICORN STDOUT:", out)
        print("UVICORN STDERR:", err)
        raise
    try:
        res = asyncio.run(run_benchmark(base_url, args.total, args.concurrency))
        print(
            f"10k Local Benchmark: total={res['total']} concurrency={res['concurrency']} "
            f"wall={res['wall_s']:.2f}s rps={res['rps']:.1f} req/s "
            f"statuses={res['status_counts']} errors={res['errors']} {res['error_counts']} "
            f"p50={res['p50_ms']:.1f}ms p95={res['p95_ms']:.1f}ms p99={res['p99_ms']:.1f}ms max={res['max_ms']:.1f}ms"
        )
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
