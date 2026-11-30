import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, sep } from "node:path";

const pairs = [
  ["README.md", "README.es.md"],
  ["CONTRIBUTING.md", "CONTRIBUTING.es.md"],
  ["VERSIONING.md", "VERSIONING.es.md"],
  ["CODE_OF_CONDUCT.md", "CODE_OF_CONDUCT.es.md"],
  ["GOVERNANCE.md", "GOVERNANCE.es.md"],
  ["SUPPORT.md", "SUPPORT.es.md"],
  ["SECURITY.md", "SECURITY.es.md"],
  ["AUTHORS.md", "AUTHORS.es.md"],
  ["LICENSE_EXPLAINED.md", "LICENCIA.es.md"],
  ["NOTICE", "NOTICE.es"],
];
const posix = (path) => path.split(sep).join("/");
const failures = [];

for (const [primary, spanish] of pairs) {
  if (!existsSync(primary)) failures.push(`missing primary document: ${primary}`);
  if (!existsSync(spanish)) failures.push(`missing Spanish counterpart: ${spanish}`);
  if (!existsSync(primary) || !existsSync(spanish)) continue;
  const primaryText = readFileSync(primary, "utf8");
  const spanishText = readFileSync(spanish, "utf8");
  const toSpanish = posix(relative(dirname(primary), spanish));
  const toPrimary = posix(relative(dirname(spanish), primary));
  if (!primaryText.includes(toSpanish)) failures.push(`${primary} does not link ${toSpanish}`);
  if (!spanishText.includes(toPrimary)) failures.push(`${spanish} does not link ${toPrimary}`);
}

if (failures.length > 0) throw new Error(`incomplete i18n parity:\n- ${failures.join("\n- ")}`);
console.log(`i18n parity: ${pairs.length} EN/ES pairs`);
