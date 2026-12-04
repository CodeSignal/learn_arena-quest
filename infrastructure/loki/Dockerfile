# Loki with the sandbox's configuration.
FROM grafana/loki:3.7.11
COPY infrastructure/loki/config.yml /etc/loki/arena.yml
CMD ["-config.file=/etc/loki/arena.yml"]
