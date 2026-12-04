# Fluent Bit with the sandbox's configuration: service logs to Loki.
FROM fluent/fluent-bit:5.2.1
COPY infrastructure/fluent-bit/fluent-bit.conf /fluent-bit/etc/arena.conf
COPY infrastructure/fluent-bit/parsers.conf /fluent-bit/etc/arena-parsers.conf
# This image has no shell to work the host out in. Loki's name in Docker
# Compose is the default; where everything shares one host, set 127.0.0.1.
ENV LOKI_HOST=loki
EXPOSE 5140/udp 5141/udp 5142/udp
CMD ["/fluent-bit/bin/fluent-bit", "-c", "/fluent-bit/etc/arena.conf"]
