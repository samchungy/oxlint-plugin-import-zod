import type { ESTree, Rule } from '@oxlint/plugins';

type ImportSpecifier = ESTree.ImportSpecifier;
type ImportDefaultSpecifier = ESTree.ImportDefaultSpecifier;
type ImportDeclaration = ESTree.ImportDeclaration;
type ImportDeclarationSpecifier = ESTree.ImportDeclarationSpecifier;
type ImportNamespaceSpecifier = ESTree.ImportNamespaceSpecifier;
type NamespaceTarget = ImportSpecifier | ImportDefaultSpecifier;

// Entry points which re-export `zod/v4/core` as `core`.
const CORE_PARENT_SOURCES = new Set(['zod', 'zod/mini', 'zod/v4', 'zod/v4-mini', 'zod/v4/mini']);
// Entry points whose default import stands for the zod namespace. Other subpaths
// (e.g. `zod/v4/locales/*`) have their own default exports.
const DEFAULT_NAMESPACE_SOURCES = new Set([...CORE_PARENT_SOURCES, 'zod/v3']);
const CORE_SUBMODULE_SOURCE = 'zod/v4/core';
const CORE_SUBMODULE_NAME = 'core';
// Default imports from the entry points above (any local name) are converted;
// named imports only need converting when they bind one of these exports.
const NAMESPACE_TARGET_NAMES = new Set(['z', CORE_SUBMODULE_NAME]);

const isImportSpecifier = (specifier: ImportDeclarationSpecifier): specifier is ImportSpecifier =>
  specifier.type === 'ImportSpecifier';

const isImportDefaultSpecifier = (
  specifier: ImportDeclarationSpecifier,
): specifier is ImportDefaultSpecifier => specifier.type === 'ImportDefaultSpecifier';

const isImportNamespaceSpecifier = (
  specifier: ImportDeclarationSpecifier,
): specifier is ImportNamespaceSpecifier => specifier.type === 'ImportNamespaceSpecifier';

const getImportedName = (specifier: ImportSpecifier): string =>
  specifier.imported.type === 'Identifier' ? specifier.imported.name : '';

// `core` has its own namespace entry point at `zod/v4/core`; every other import
// keeps its original source.
const resolveNamespaceSource = (importedName: string, originalSource: string): string =>
  importedName === CORE_SUBMODULE_NAME && CORE_PARENT_SOURCES.has(originalSource)
    ? CORE_SUBMODULE_SOURCE
    : originalSource;

// Renders a single specifier back to source text, preserving aliasing and
// per-specifier `type` modifiers (which only matter outside a type-only import).
const printSpecifier = (specifier: NamespaceTarget, isTypeOnlyImport: boolean): string => {
  if (specifier.type === 'ImportDefaultSpecifier') {
    return specifier.local.name;
  }

  const importedName = getImportedName(specifier);
  const localName = specifier.local.name;
  const typeModifier = !isTypeOnlyImport && specifier.importKind === 'type' ? 'type ' : '';

  return importedName === localName
    ? `${typeModifier}${importedName}`
    : `${typeModifier}${importedName} as ${localName}`;
};

// Renders `import [type] Default, { named, ... } from '<source>';` (or with
// `* as name`) for whatever specifiers remain after extracting a target.
const printImportStatement = (
  specifiers: ImportDeclarationSpecifier[],
  source: string,
  isTypeOnlyImport: boolean,
): string => {
  const parts: string[] = [];
  const defaultSpecifier = specifiers.find(isImportDefaultSpecifier);
  const namespaceSpecifier = specifiers.find(isImportNamespaceSpecifier);
  const namedSpecifiers = specifiers.filter(isImportSpecifier);

  if (defaultSpecifier) {
    parts.push(printSpecifier(defaultSpecifier, isTypeOnlyImport));
  }
  if (namespaceSpecifier) {
    parts.push(`* as ${namespaceSpecifier.local.name}`);
  }
  if (namedSpecifiers.length > 0) {
    parts.push(`{ ${namedSpecifiers.map((s) => printSpecifier(s, isTypeOnlyImport)).join(', ')} }`);
  }

  return `import ${isTypeOnlyImport ? 'type ' : ''}${parts.join(', ')} from '${source}';`;
};

const printNamespaceImport = (
  localName: string,
  source: string,
  isTypeOnlyImport: boolean,
): string => `import ${isTypeOnlyImport ? 'type ' : ''}* as ${localName} from '${source}';`;

const rule: Rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Enforce using namespace imports for zod',
      url: 'https://github.com/samchungy/oxlint-plugin-import-zod/blob/main/docs/rules/prefer-zod-namespace.md',
    },
    fixable: 'code',
    schema: [],
    messages: {
      preferNamespaceImport:
        'Import zod as a namespace (import * as z from "zod") instead of destructuring its exports or using default imports',
    },
  },

  createOnce(context) {
    return {
      ImportDeclaration(node: ImportDeclaration) {
        // Only target imports from 'zod' or 'zod/*'
        if (node.source.value !== 'zod' && !node.source.value.startsWith('zod/')) {
          return;
        }

        // Single pass over specifiers instead of filtering the array twice.
        const namedSpecifiers: ImportSpecifier[] = [];
        const defaultSpecifiers: ImportDefaultSpecifier[] = [];
        for (const specifier of node.specifiers) {
          if (isImportSpecifier(specifier)) {
            namedSpecifiers.push(specifier);
          } else if (isImportDefaultSpecifier(specifier)) {
            defaultSpecifiers.push(specifier);
          }
        }

        const isTypeOnlyImport = node.importKind === 'type';
        const originalSource = node.source.value;

        const targets: NamespaceTarget[] = [
          ...(DEFAULT_NAMESPACE_SOURCES.has(originalSource) ? defaultSpecifiers : []),
          ...namedSpecifiers.filter((s) => NAMESPACE_TARGET_NAMES.has(getImportedName(s))),
        ];
        if (targets.length === 0) {
          return;
        }

        for (const target of targets) {
          const importedName =
            target.type === 'ImportSpecifier' ? getImportedName(target) : undefined;
          const importSource =
            importedName === undefined
              ? originalSource
              : resolveNamespaceSource(importedName, originalSource);
          const isTypeOnlyTarget =
            isTypeOnlyImport || (target.type === 'ImportSpecifier' && target.importKind === 'type');

          context.report({
            node: target,
            messageId: 'preferNamespaceImport',
            fix(fixer) {
              const namespaceImport = printNamespaceImport(
                target.local.name,
                importSource,
                isTypeOnlyTarget,
              );

              const remainingSpecifiers = node.specifiers.filter((s) => s !== target);

              if (remainingSpecifiers.length === 0) {
                return fixer.replaceText(node, namespaceImport);
              }

              const remainderImport = printImportStatement(
                remainingSpecifiers,
                originalSource,
                isTypeOnlyImport,
              );

              return fixer.replaceText(node, `${namespaceImport}\n${remainderImport}`);
            },
          });
        }
      },
    };
  },
};

export default rule;
