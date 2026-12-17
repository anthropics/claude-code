const tailOf = (root: string, folders: number) =>
  root.split(/[\\/]/).slice(-folders).join('/')

export const repositoryNamesOf = (roots: readonly string[]): string[] =>
  roots.map(root => {
    const tails = root.split(/[\\/]/).map((_, at) => tailOf(root, at + 1))

    const isOwn = (tail: string, at: number) =>
      roots.filter(other => tailOf(other, at + 1) === tail).length === 1

    return tails.find(isOwn) ?? root
  })
