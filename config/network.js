import dns from "node:dns";
import net from "node:net";

// Google often resolves to IPv6 first. A stalled IPv6 route makes fetch wait
// the full connect timeout instead of continuing on IPv4.
dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamily(true);
net.setDefaultAutoSelectFamilyAttemptTimeout(250);
