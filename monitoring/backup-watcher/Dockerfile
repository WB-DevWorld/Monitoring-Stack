# Watches the age and size of the newest backup in each Backblaze folder (watcher.py). Standard library only. Built
# from the repository root, like the other images here.
# python 3.13.18, multi-arch index digest read on 2026-12-28 with `docker pull`.
FROM python:3.13-alpine@sha256:2dafa4c95926379dcc636436837cce19e084c7c42cf65f141e011529febca06e
COPY monitoring/backup-watcher/watcher.py /opt/backup-watcher/watcher.py
USER 65534:65534
ENTRYPOINT ["python", "-u", "/opt/backup-watcher/watcher.py"]
CMD []
