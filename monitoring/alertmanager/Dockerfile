# Alertmanager for the monitoring server, with its configuration template built in (built from the repository
# root, see compose.yaml). prom/alertmanager v0.35.1, multi-arch index digest read on 2026-12-02.
FROM prom/alertmanager:v0.35.1@sha256:4e3d029e69c7f61dd53a2b31a3dc427a2b81736cffca185c0854075e07969e36
COPY shared/config-lib.sh /etc/alertmanager/config-lib.sh
COPY monitoring/alertmanager/entrypoint.sh /etc/alertmanager/entrypoint.sh
COPY monitoring/alertmanager/alertmanager.yml.tmpl /etc/alertmanager/alertmanager.yml.tmpl
COPY monitoring/alertmanager/templates/ /etc/alertmanager/templates/
ENTRYPOINT ["/bin/sh", "/etc/alertmanager/entrypoint.sh"]
CMD ["--config.file=/tmp/rendered/alertmanager.yml", "--storage.path=/alertmanager"]
