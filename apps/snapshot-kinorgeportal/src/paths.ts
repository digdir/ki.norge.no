// Up to eight characters, so a page slug with a dot is not taken for a file. webmanifest is the one longer one the
// site uses (Layout.astro links /manifest.webmanifest).
const FILE_EXTENSION_PATTERN = /\.([a-z0-9]{1,8}|webmanifest)$/i;

/** The file extension of the last path segment ("png" for "/media/a/b.png?width=1"), or undefined for pages. */
export function fileExtension(path: string): string | undefined {
	const lastSegment = path.split(/[?#]/)[0].split('/').pop() ?? '';
	return FILE_EXTENSION_PATTERN.exec(lastSegment)?.[1]?.toLowerCase();
}

export function hasFileExtension(path: string): boolean {
	return fileExtension(path) !== undefined;
}
