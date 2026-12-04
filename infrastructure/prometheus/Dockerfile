# Prometheus with the sandbox's scrape configuration.
FROM prom/prometheus:v3.16.0
COPY infrastructure/prometheus/prometheus.yml /etc/prometheus/prometheus.yml.template
COPY --chmod=755 infrastructure/prometheus/start.sh /arena-start.sh
ENTRYPOINT ["/arena-start.sh"]
