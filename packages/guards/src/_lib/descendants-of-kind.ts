import {
  type CallExpression,
  type PropertyAssignment,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
} from "ts-morph";

// ts-morph walks the whole file on every query and the guards repeat the same kinds over the same
// files (CallExpression in 37 places); caching is sound because no guard mutates the tree.
function perFile<T>(find: (sf: SourceFile) => T[]): (sf: SourceFile) => readonly T[] {
  const found = new WeakMap<SourceFile, readonly T[]>();
  return (sf) => {
    let nodes = found.get(sf);
    if (nodes === undefined) {
      nodes = find(sf);
      found.set(sf, nodes);
    }
    return nodes;
  };
}

export const callExpressionsOf = perFile<CallExpression>((sf) =>
  sf.getDescendantsOfKind(SyntaxKind.CallExpression),
);
export const propertyAssignmentsOf = perFile<PropertyAssignment>((sf) =>
  sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment),
);
export const variableDeclarationsOf = perFile<VariableDeclaration>((sf) =>
  sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration),
);
