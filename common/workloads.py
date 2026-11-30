"""CPU-bound benchmark workload functions for client-server performance testing.

All workload functions are defined at the module top-level to ensure they can be
pickled by multiprocessing (required on Windows with the 'spawn' start method).
Deterministic seeds are used to guarantee reproducible results across runs.
"""

from __future__ import annotations

import hashlib
import random
from typing import Any, Callable

__all__ = [
    "is_prime",
    "prime_count",
    "matrix_mult",
    "hash_chain",
    "execute_job",
    "WORKLOAD_REGISTRY",
]


def is_prime(k: int) -> bool:
    """Check if an integer k is prime using trial division.

    Args:
        k: Integer to test.

    Returns:
        bool: True if k is prime, False otherwise.
    """
    if k < 2:
        return False
    if k == 2:
        return True
    if k % 2 == 0:
        return False

    divisor = 3
    while divisor * divisor <= k:
        if k % divisor == 0:
            return False
        divisor += 2

    return True


def prime_count(n: int = 200000) -> int:
    """Count the number of prime numbers strictly less than n using trial division.

    Default n=200000 takes approximately 0.5 to 2.0 seconds in pure Python.

    Args:
        n: Upper bound (exclusive). Defaults to 200,000.

    Returns:
        int: Total number of primes strictly less than n.
    """
    if n <= 2:
        return 0

    count = 1  # 2 is prime
    for candidate in range(3, n, 2):
        if is_prime(candidate):
            count += 1

    return count


def matrix_mult(size: int = 150, seed: int = 42) -> list[list[float]]:
    """Multiply two square matrices of dimension size x size in pure Python.

    Uses a fixed random seed for deterministic generation.
    Default size=150 takes approximately 0.5 to 2.0 seconds in pure Python.

    Args:
        size: Dimension of the square matrices. Defaults to 150.
        seed: Random seed for deterministic generation. Defaults to 42.

    Returns:
        list[list[float]]: The resulting product matrix of dimension size x size.
    """
    rng = random.Random(seed)
    mat_a = [[rng.random() for _ in range(size)] for _ in range(size)]
    mat_b = [[rng.random() for _ in range(size)] for _ in range(size)]

    # Transpose B for memory locality and fast row-wise dot products
    mat_b_t = list(zip(*mat_b))

    result = [
        [sum(a * b for a, b in zip(row_a, col_b)) for col_b in mat_b_t]
        for row_a in mat_a
    ]

    return result


def hash_chain(rounds: int = 500000, seed: str = "pdc_benchmark_seed") -> str:
    """Perform repeated SHA-256 hashing in a chain.

    Default rounds=500000 takes approximately 0.5 to 1.5 seconds.

    Args:
        rounds: Number of sequential SHA-256 hashing iterations. Defaults to 500,000.
        seed: Initial seed string for the hash chain. Defaults to "pdc_benchmark_seed".

    Returns:
        str: Final hexadecimal SHA-256 digest string.
    """
    current = seed.encode("utf-8")
    for _ in range(rounds):
        current = hashlib.sha256(current).digest()

    return current.hex()


WORKLOAD_REGISTRY: dict[str, Callable[..., Any]] = {
    "prime_count": prime_count,
    "prime": prime_count,
    "primes": prime_count,
    "matrix_mult": matrix_mult,
    "matrix": matrix_mult,
    "hash_chain": hash_chain,
    "hash": hash_chain,
}


def execute_job(
    job_name: str,
    params: dict[str, Any] | list[Any] | tuple[Any, ...] | Any = None,
) -> Any:
    """Dispatcher function that invokes the appropriate workload by name.

    Args:
        job_name: Name of the workload to run ('prime_count', 'matrix_mult', 'hash_chain').
        params: Parameters to forward to the workload function. Can be a dictionary of
                keyword arguments, a sequence of positional arguments, a single scalar value,
                or None to use function defaults.

    Returns:
        Any: Result returned by the executed workload function.

    Raises:
        ValueError: If job_name does not match any registered workload.
    """
    normalized_name = job_name.lower().strip()
    func = WORKLOAD_REGISTRY.get(normalized_name)

    if func is None:
        supported = ", ".join(sorted(set(WORKLOAD_REGISTRY.keys())))
        raise ValueError(
            f"Unknown job '{job_name}'. Supported jobs: {supported}"
        )

    if params is None:
        return func()
    if isinstance(params, dict):
        return func(**params)
    if isinstance(params, (list, tuple)):
        return func(*params)
    return func(params)
