import os from "node:os";

// Only loaded by the local preview launcher if the host blocks interface enumeration.
os.networkInterfaces = () => ({ lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }] });
