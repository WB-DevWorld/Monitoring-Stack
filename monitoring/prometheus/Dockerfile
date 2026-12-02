# Prometheus for the monitoring server, with its configuration and alert rules built in. Built by Dokploy from the
# repository root (compose.yaml: build context ..), so a redeploy always runs the configuration of that commit.
# prom/prometheus v3.16.0, multi-arch index digest read on 2026-12-02 with `docker buildx imagetools inspect`.
FROM prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06
COPY shared/config-lib.sh /etc/prometheus/config-lib.sh
COPY monitoring/prometheus/entrypoint.sh /etc/prometheus/entrypoint.sh
COPY monitoring/prometheus/prometheus.yml /etc/prometheus/prometheus.yml
COPY monitoring/prometheus/rules/ /etc/prometheus/rules/
ENTRYPOINT ["/bin/sh", "/etc/prometheus/entrypoint.sh"]
CMD ["--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus"]
