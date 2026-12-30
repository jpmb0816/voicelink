#!/usr/bin/env bash
# Run on Linux with CMake, Ninja and MinGW-w64 POSIX on PATH.
# Pass the prepared qwentts.cpp tree described in README.txt and a staging directory.
set -eu
source_dir=$(realpath "${1:?Pass the prepared qwentts.cpp source directory}")
output_dir=${2:?Pass the output directory}
worker="$(dirname "$0")/worker.cpp"
mkdir -p "$output_dir"
build_dir=$(mktemp -d)
echo "Building in $build_dir"
export CMAKE_BUILD_PARALLEL_LEVEL=${CMAKE_BUILD_PARALLEL_LEVEL:-2}

for variant in fast basic; do
  cpu=ON
  if [[ $variant == basic ]]; then cpu=OFF; fi
  build="$build_dir/$variant"
  cmake -G Ninja -S "$source_dir" -B "$build" \
    -DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=AMD64 \
    -DCMAKE_C_COMPILER=x86_64-w64-mingw32-gcc-posix \
    -DCMAKE_CXX_COMPILER=x86_64-w64-mingw32-g++-posix \
    -DCMAKE_RC_COMPILER=x86_64-w64-mingw32-windres \
    -DCMAKE_EXE_LINKER_FLAGS="-static -static-libgcc -static-libstdc++ -s" \
    -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DGGML_AVX2=$cpu \
    -DGGML_FMA=$cpu -DGGML_F16C=$cpu -DGGML_AVX=$cpu -DGGML_SSE42=$cpu \
    -DBUILD_SHARED_LIBS=OFF -DGGML_OPENMP=OFF -DGGML_BACKEND_DL=OFF
  cmake --build "$build" --target qwen-core ggml ggml-cpu
  x86_64-w64-mingw32-g++-posix -std=c++17 -O3 -DQWEN_STATIC -I"$source_dir/src" \
    "$worker" -static -s "$build/libqwen-core.a" "$build/ggml/src/ggml.a" \
    "$build/ggml/src/ggml-cpu.a" "$build/ggml/src/ggml-base.a" \
    -o "$output_dir/qwen-$variant.exe"
done
