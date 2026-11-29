export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === 'string');
}

export function invalidAppJsonField(content: unknown): string | undefined {
  if (!isPlainObject(content) || !isStringArray(content.pages)) {
    return 'pages';
  }

  for (const field of ['subPackages', 'subpackages']) {
    const packages = content[field];
    if (
      packages !== undefined &&
      (!Array.isArray(packages) ||
        !Array.from(packages).every(
          (pkg) =>
            isPlainObject(pkg) &&
            typeof pkg.root === 'string' &&
            pkg.root.length > 0 &&
            isStringArray(pkg.pages),
        ))
    ) {
      return field;
    }
  }

  const components = content.usingComponents;
  if (
    components !== undefined &&
    (!isPlainObject(components) ||
      !Object.values(components).every((value) => typeof value === 'string'))
  ) {
    return 'usingComponents';
  }

  return undefined;
}
