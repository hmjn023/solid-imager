export function redPsd(width: number, height: number) {
	// Version 1, three 8-bit RGB planes, empty resource and layer sections.
	const psd = Buffer.alloc(40 + width * height * 3);
	psd.write("8BPS");
	psd.writeUInt16BE(1, 4);
	psd.writeUInt16BE(3, 12);
	psd.writeUInt32BE(height, 14);
	psd.writeUInt32BE(width, 18);
	psd.writeUInt16BE(8, 22);
	psd.writeUInt16BE(3, 24);
	psd.fill(255, 40, 40 + width * height);
	return psd;
}
