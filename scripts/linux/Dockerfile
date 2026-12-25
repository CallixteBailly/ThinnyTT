# ThinnyTT in a container, on any Linux machine that runs Docker.
#
#   bash scripts/build-linux.sh arm64     # the architecture of the machine that runs Docker
#   docker build -f scripts/linux/Dockerfile --build-arg PACKAGE=thinnytt-linux-arm64 \
#     -t thinnytt dist/linux
#   docker run -d --name thinnytt -p 47322:47322 -v thinnytt:/data \
#     -e THINNY_ASSISTANT_KEY=the-key-of-the-assistant thinnytt
#   docker exec thinnytt /opt/thinnytt/thinny-daemon pairing-code
#
# The phone is the console: the daemon opens its second ear by itself here (THINNY_REMOTE_ACCESS)
# and keeps its base in /data. On the phone, open http://<address of the machine>:47322/pair and
# enter the code. The agents are those installed in the image: none by default, so the assistant
# answers and prepares, and a machine of the owner does the work.
FROM debian:bookworm-slim
# The daemon launches its commands through the shell of the machine, reads the sessions of
# the agents through git, and calls the model APIs over https: zsh is the shell it finds
# first, git reads the conversations, ca-certificates lets the requests leave.
RUN apt-get update \
    && apt-get install -y --no-install-recommends zsh git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
# The folder build-linux.sh wrote for the architecture of the machine: x64 unless said otherwise.
ARG PACKAGE=thinnytt-linux-x64
COPY ${PACKAGE} /opt/thinnytt
ENV HOME=/data \
    THINNY_REMOTE_ACCESS=true
VOLUME /data
EXPOSE 47322
ENTRYPOINT ["/opt/thinnytt/thinny-daemon"]
