import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';

// Where a phone can reach this computer, and who is near enough to try.

const near = new net.BlockList();
near.addSubnet('127.0.0.0', 8);
near.addSubnet('10.0.0.0', 8);
near.addSubnet('172.16.0.0', 12);
near.addSubnet('192.168.0.0', 16);
near.addSubnet('169.254.0.0', 16);
const TAILSCALE = new net.BlockList();
TAILSCALE.addSubnet('100.64.0.0', 10);
near.addSubnet('100.64.0.0', 10);
near.addAddress('::1', 'ipv6');
near.addSubnet('fc00::', 7, 'ipv6');
near.addSubnet('fe80::', 10, 'ipv6');

/** Home networks and Tailscale. A computer with a public address stays closed to the internet. */
export const isNear = (address: string | undefined): boolean => {
	const family = net.isIP(address ?? '');
	return family !== 0 && near.check(address!, family === 6 ? 'ipv6' : 'ipv4');
};

/** Networks of containers and virtual machines, which no phone is on. */
const VIRTUAL = /^(docker|br-|veth|virbr|podman|cni|lxc|waydroid|vmnet)/;

/** The home network first, then Tailscale, then the name, which outlives a new address. */
export function reachableAt(
	interfaces = os.networkInterfaces(),
	hasMdns = fs.existsSync('/run/avahi-daemon/socket')
): string[] {
	const addresses = Object.entries(interfaces)
		.filter(([name]) => !VIRTUAL.test(name))
		.flatMap(([, list]) => list ?? [])
		.filter((a) => a.family === 'IPv4' && !a.internal && isNear(a.address))
		.map((a) => a.address);
	const overTailscale = (a: string) => TAILSCALE.check(a);
	return [
		...addresses.filter((a) => !overTailscale(a)),
		...addresses.filter(overTailscale),
		...(hasMdns ? [`${os.hostname().split('.')[0]}.local`] : [])
	];
}

/** The command that opens the port, when ufw is on and has no rule for it. */
export function firewallHint(port: number, folder = '/etc/ufw'): string | null {
	const read = (name: string) => {
		try {
			return fs.readFileSync(`${folder}/${name}`, 'utf8');
		} catch {
			return '';
		}
	};
	if (!/^ENABLED=yes/m.test(read('ufw.conf'))) return null;
	const open = new RegExp(`^-A .*--dports? (?:\\S*,)?${port}(?:,\\S*)? .*-j ACCEPT`, 'm');
	return open.test(read('user.rules')) ? null : `sudo ufw allow ${port}/tcp`;
}
