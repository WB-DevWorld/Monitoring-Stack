# Deletes visit records past their keeping time, once a day (cleanup.sh). Umami has no setting for this. Built from
# the repository root on the same PostgreSQL image as Umami's database; it runs psql only, as user postgres.
FROM postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
COPY shared/config-lib.sh /opt/visits/config-lib.sh
COPY monitoring/umami-cleanup/cleanup.sh /opt/visits/cleanup.sh
COPY monitoring/umami-cleanup/cleanup.sql /opt/visits/cleanup.sql
USER postgres
ENTRYPOINT ["/bin/sh", "/opt/visits/cleanup.sh"]
CMD []
