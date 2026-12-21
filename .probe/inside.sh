#!/bin/bash
# runs as root in the container
T=/home/openhands/.openhands/tenants/0123456789abcdef01234567
useradd -M -d $T neo-u1 2>/dev/null
mkdir -p $T/.tmp $T/p; cp /probe/* $T/p/; chown -R neo-u1 $T; chmod 755 /home/openhands /home/openhands/.openhands 2>/dev/null
id; env | sort | sed 's/=.*KEY.*//' ; ls -la /usr/bin/chromium /usr/lib/chromium/chromium; ls /etc/chromium.d; cat /etc/chromium.d/* | grep -v '^#'; df -h /dev/shm
mkdir -p /run/neo/t; ln -s $T/.tmp /run/neo/t/20001
mkdir -p $T/proj; cp /src/neome-replay.mjs $T/p/replay.mjs; chown -R neo-u1 $T
su neo-u1 -s /bin/bash -c "cd $T/p && env HOME=$T TMPDIR=${SHORT:+/run/neo/t/20001} USER=neo-u1 DISPLAY=:1 LONG=$T/.tmp bash probe.sh"
