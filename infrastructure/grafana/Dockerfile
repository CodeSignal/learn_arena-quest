# Grafana with the Arena Quest data sources, dashboards, and alerts provisioned.
#
# Two sets, chosen when the container starts (see start.sh):
#   /etc/grafana/provisioning             the analytics database and its dashboards
#   /etc/grafana/provisioning-operations  the same, plus Prometheus, Loki, the
#                                         services dashboard, and the alerts
FROM grafana/grafana:13.3.0
COPY infrastructure/grafana/provisioning /etc/grafana/provisioning
COPY infrastructure/grafana/provisioning /etc/grafana/provisioning-operations
COPY infrastructure/grafana/provisioning-operations /etc/grafana/provisioning-operations
COPY --chmod=755 infrastructure/grafana/start.sh /arena-start.sh
# 3000 is the sandbox's front door, so Grafana listens elsewhere.
ENV GF_SERVER_HTTP_PORT=3001
EXPOSE 3001
ENTRYPOINT ["/arena-start.sh"]
