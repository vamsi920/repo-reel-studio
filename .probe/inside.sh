#!/bin/bash
# runs as root in the container
T=/home/openhands/.openhands/agent-canvas/tenants/0123456789abcdef01234567
useradd -M -d $T neo-u1 2>/dev/null
mkdir -p $T/.tmp $T/p; cp /probe/* $T/p/; chown -R neo-u1 $T; chmod 755 /home/openhands /home/openhands/.openhands 2>/dev/null
id; env | sort | sed 's/=.*KEY.*//' ; ls -la /usr/bin/chromium /usr/lib/chromium/chromium; ls /etc/chromium.d; cat /etc/chromium.d/* | grep -v '^#'; df -h /dev/shm
su neo-u1 -s /bin/bash -c "cd $T/p && env HOME=$T TMPDIR=$T/.tmp USER=neo-u1 DISPLAY='$DISPLAY' DBUS_SESSION_BUS_ADDRESS='$DBUS_SESSION_BUS_ADDRESS' bash probe.sh"
