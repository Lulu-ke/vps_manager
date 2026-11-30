#!/bin/bash
# pgAdmin 4 container with webserver auto-login for the dashboard SSO (alpha.101).
# Run as root on the VPS. Requires /root/pgadmin-credentials.txt (chmod 600, not committed)
# containing EMAIL=, PASSWORD= and SECRET= (the value nginx sends as X-Pgadmin-Webserver-Secret).
# See installer/webtools/pgadmin-vhost.conf for the :8405 reverse proxy.
. /root/pgadmin-credentials.txt
docker rm -f pgadmin4 >/dev/null 2>&1
docker volume create pgadmin_data >/dev/null
docker run -d --name pgadmin4 --restart unless-stopped \
 --add-host=host.docker.internal:host-gateway \
 -v pgadmin_data:/var/lib/pgadmin \
 -e PGADMIN_DEFAULT_EMAIL=$EMAIL \
 -e PGADMIN_DEFAULT_PASSWORD=$PASSWORD \
 -e 'PGADMIN_CONFIG_AUTHENTICATION_SOURCES=["webserver","internal"]' \
 -e PGADMIN_CONFIG_WEBSERVER_AUTO_CREATE_USER=True \
 -e "PGADMIN_CONFIG_WEBSERVER_REMOTE_USER='HTTP_X_FORWARDED_USER'" \
 -e PGADMIN_CONFIG_WEBSERVER_REMOTE_USER_FROM_HEADER=True \
 -e 'PGADMIN_CONFIG_WEBSERVER_TRUSTED_PROXIES=["172.16.0.0/12","::ffff:0:0/96"]' \
 -e "PGADMIN_CONFIG_WEBSERVER_SHARED_SECRET='$SECRET'" \
 -e PGADMIN_CONFIG_MASTER_PASSWORD=True \
 -e PGADMIN_CONFIG_PROXY_X_FOR=1 \
 -e PGADMIN_CONFIG_PROXY_X_HOST=1 \
 -e PGADMIN_CONFIG_PROXY_X_PROTO=1 \
 -e PGADMIN_CONFIG_PROXY_X_ADDR=1 \
 -e "PGADMIN_CONFIG_PROXY_X_PREFIX=''" \
 -e 'PGADMIN_CONFIG_CSRF_TRUSTED_ORIGINS=["https://95.211.164.33:8405"]' \
 -p 127.0.0.1:5050:80 dpage/pgadmin4:9 >/dev/null && echo CONTAINER_OK
