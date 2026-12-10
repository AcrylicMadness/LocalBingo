#!/usr/bin/python3
"""Publish an mDNS CNAME so the alias follows Avahi's own host addresses."""

import signal
import sys

import dbus
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

ALIAS = "bingo.vault-mini.local"
AVAHI = "org.freedesktop.Avahi"


def wire_name(name):
    labels = [label.encode("idna") for label in str(name).rstrip(".").split(".")]
    if not labels or any(not 1 <= len(label) <= 63 for label in labels):
        raise ValueError("Invalid mDNS target name")
    return b"".join(bytes([len(label)]) + label for label in labels) + b"\x00"


def main():
    DBusGMainLoop(set_as_default=True)
    bus = dbus.SystemBus()
    loop = GLib.MainLoop()
    failed = False

    def retry(reason):
        nonlocal failed
        failed = True
        print(reason, file=sys.stderr, flush=True)
        loop.quit()

    def owner_changed(name, old, new):
        if old and old != new:
            retry("Avahi restarted; reconnecting")

    bus.add_signal_receiver(owner_changed, signal_name="NameOwnerChanged",
                            dbus_interface="org.freedesktop.DBus", arg0=AVAHI)
    server = dbus.Interface(bus.get_object(AVAHI, "/"), AVAHI + ".Server")
    if server.GetState() != 2:  # AVAHI_SERVER_RUNNING
        raise RuntimeError("Avahi is not ready yet")
    target = str(server.GetHostNameFqdn())
    group = dbus.Interface(bus.get_object(AVAHI, server.EntryGroupNew()), AVAHI + ".EntryGroup")

    def group_changed(state, error):
        if state == 2:  # AVAHI_ENTRY_GROUP_ESTABLISHED
            print(f"Published {ALIAS} -> {target}", flush=True)
        elif state in (3, 4):
            retry(f"Hostname publication failed: {error}")

    def server_changed(state, error):
        if state != 2:
            retry(f"Avahi state changed: {state} {error}")

    group.connect_to_signal("StateChanged", group_changed)
    server.connect_to_signal("StateChanged", server_changed)
    # Unspecified interface/protocol, unique record, IN class, CNAME type, 120s TTL.
    group.AddRecord(-1, -1, dbus.UInt32(1), ALIAS, dbus.UInt16(1), dbus.UInt16(5),
                    dbus.UInt32(120), dbus.ByteArray(wire_name(target)))
    group.Commit()
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, lambda *_: loop.quit())
    try:
        loop.run()
    finally:
        try:
            group.Free()
        except dbus.DBusException:
            pass
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
