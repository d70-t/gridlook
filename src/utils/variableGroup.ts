export function getVariableGroup(name: string) {
  const slashIndex = name.lastIndexOf("/");
  return slashIndex === -1 ? "" : name.slice(0, slashIndex);
}
