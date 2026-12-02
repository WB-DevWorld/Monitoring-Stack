# Prometheus in agent mode for an app server, with its configuration built in (built from the repository root,
# see compose.yaml). prom/prometheus v3.16.0, multi-arch index digest read on 2026-12-02.
FROM prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06
COPY shared/config-lib.sh /etc/prometheus/config-lib.sh
COPY agent/prometheus/entrypoint.sh /etc/prometheus/entrypoint.sh
COPY agent/prometheus/prometheus.yml.tmpl /etc/prometheus/prometheus.yml.tmpl
COPY agent/prometheus/scrape.d/ /etc/prometheus/scrape.d/
COPY agent/prometheus/targets/ /etc/prometheus/targets/
ENTRYPOINT ["/bin/sh", "/etc/prometheus/entrypoint.sh"]
CMD ["--agent", "--config.file=/tmp/rendered/prometheus.yml", "--storage.agent.path=/prometheus"]
