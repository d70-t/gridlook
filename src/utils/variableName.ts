export function getVariableGroup(name: string) {
  const slashIndex = name.lastIndexOf("/");
  return slashIndex === -1 ? "" : name.slice(0, slashIndex);
}

export function getVariableBasename(name: string) {
  return name.slice(name.lastIndexOf("/") + 1);
}
