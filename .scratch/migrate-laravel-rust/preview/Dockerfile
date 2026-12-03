# Preview image for the Laravel for Rust control plane.
#
# The binary is compiled on the host (same glibc as ubuntu:24.04) so this image
# only packages the release build and the Vite assets. The production image in
# Fase 7 builds inside Docker; see .scratch/migrate-laravel-rust/spec.md.
FROM ubuntu:24.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY laravel/laravel ./laravel
COPY laravel/public ./public
COPY laravel/resources/views ./resources/views
COPY laravel/storage ./storage

ENV SERVER_HOST=0.0.0.0
ENV SERVER_PORT=3000
EXPOSE 3000

CMD ["./laravel"]
