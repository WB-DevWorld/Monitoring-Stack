# Umami (visit statistics) with a start script that replaces the well-known first password before anyone can reach
# the sign-in page. Built from the repository root. Umami 3.5.1, the project's own image on Docker Hub, multi-arch
# index digest read on 2026-12-24. Runs as the image's unprivileged user nextjs (uid 1001).
FROM umamisoftware/umami:3.5.1@sha256:d7cede5d0b2385330c6dbd8951b8dff0230b8788aac40e21cf2c41903ee745cd
COPY shared/config-lib.sh /opt/visits/config-lib.sh
COPY monitoring/umami/start.sh /opt/visits/start.sh
COPY monitoring/umami/first-password.mjs /app/scripts/first-password.mjs
ENTRYPOINT ["/bin/sh", "/opt/visits/start.sh"]
CMD []
