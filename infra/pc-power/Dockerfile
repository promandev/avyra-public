# pc-power: Wake-on-LAN y apagado del PC. Sólo la librería estándar de Python y
# el cliente de SSH, para que quepa sin problemas en la Raspberry.
FROM alpine:3.22

RUN apk add --no-cache python3 openssh-client-default tzdata

WORKDIR /app
COPY server.py .

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
CMD ["python3", "/app/server.py"]
