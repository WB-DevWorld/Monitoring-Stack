# blackbox_exporter for the monitoring server, with its module file built in (built from the repository root).
# prom/blackbox-exporter v0.29.1, multi-arch index digest read on 2026-12-02.
FROM prom/blackbox-exporter:v0.29.1@sha256:ea1c7aa3ef3f307cd03e85f34abb604478ccb90b567fc690da0cd9776da76b13
COPY monitoring/blackbox/blackbox.yml /etc/blackbox_exporter/config.yml
USER 65534:65534
CMD ["--config.file=/etc/blackbox_exporter/config.yml", "--web.listen-address=:9115"]
