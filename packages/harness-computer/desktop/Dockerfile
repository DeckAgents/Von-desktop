# Virtual XFCE desktop for the AI's Computer Use surface. Built on demand by `Docker.buildImage` (tag
# `deckcode/desktop:latest`). The AI drives its own container: the cursor xdotool moves belongs to this X server,
# never to the machine running Deck Code.
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV DISPLAY=:1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      dbus-x11 \
      ffmpeg \
      novnc \
      scrot \
      websockify \
      x11-utils \
      x11-xserver-utils \
      x11vnc \
      xdotool \
      xfce4 \
      xfce4-terminal \
      xvfb \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh

EXPOSE 6080
CMD ["/usr/local/bin/entrypoint.sh"]
