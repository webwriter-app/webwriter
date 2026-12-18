import { localizedText } from "./locale.js";
import { formatDuration, parseDuration } from "./duration.js";
const widgetOptionTypes = [
  "text",
  "textarea",
  "language",
  "checkbox",
  "switch",
  "number",
  "range",
  "duration",
  "date",
  "datetime-local",
  "email",
  "password",
  "tel",
  "time",
  "url",
  "object",
  "array",
  "color",
  "media",
  "select",
  "radio",
  "segmented",
  "tree",
  "reference"
];
const isBooleanOption = (type) => type === "checkbox" || type === "switch";
const isNumberOption = (type) => type === "number" || type === "range" || type === "duration";
const isTemporalOption = (type) => type === "date" || type === "datetime-local" || type === "time";
function acceptsWidgetFile(file, accept) {
  if (!accept?.trim()) return true;
  const type = file.type.split(";", 1)[0].trim().toLowerCase();
  return accept.toLowerCase().split(",").some((entry) => {
    const key = entry.trim();
    return key.startsWith(".") ? file.name.toLowerCase().endsWith(key) : key.endsWith("/*") ? type.startsWith(key.slice(0, -1)) : !!type && type === key;
  });
}
const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const optionalNumber = (value) => typeof value === "number" && Number.isFinite(value) ? value : void 0;
const optionalString = (value) => typeof value === "string" ? value : void 0;
const text = (value, locale) => typeof value === "string" || isRecord(value) ? localizedText(value, locale) : void 0;
const titleCase = (name) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll(/[-_]+/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
function widgetOptionType(type) {
  return widgetOptionTypes.includes(type) ? type : "text";
}
function widgetOptionAttribute(name, declaration) {
  if (declaration.attribute === false) return null;
  if (typeof declaration.attribute === "string") return declaration.attribute;
  return name.toLowerCase();
}
function widgetOptionValue(value, depth = 0) {
  if (value === null || value === void 0 || depth > 8) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.slice(0, 1e3).map((item) => widgetOptionValue(item, depth + 1));
  if (isRecord(value) && Object.getPrototypeOf(value) === Object.prototype || isRecord(value) && Object.getPrototypeOf(value) === null) {
    return Object.fromEntries(Object.entries(value).slice(0, 1e3).map(([key, item]) => [key, widgetOptionValue(item, depth + 1)]));
  }
  return null;
}
const invalidFlag = (value) => value !== void 0 && typeof value !== "boolean";
const availability = (decl, locale) => {
  const reason = text(decl.disabled, locale);
  const disabled = invalidFlag(decl.hidden) || invalidFlag(decl.readOnly) || decl.disabled !== void 0 && decl.disabled !== false;
  return {
    ...optionalNumber(decl.order) !== void 0 ? { order: decl.order } : {},
    ...decl.hidden === true ? { hidden: true } : {},
    ...disabled ? { disabled: reason || true } : {}
  };
};
function widgetOptionGroupState(name, declaration, locale) {
  const decl = isRecord(declaration) ? declaration : {};
  return {
    name,
    label: text(decl.label, locale) ?? titleCase(name),
    ...optionalNumber(decl.order) !== void 0 ? { order: decl.order } : {},
    ...text(decl.description, locale) ? { description: text(decl.description, locale) } : {},
    ...typeof decl.open === "boolean" ? { open: decl.open } : {}
  };
}
function optionTree(entries, locale) {
  const values = /* @__PURE__ */ new Set();
  let remaining = 1e3;
  const visit = (entries2, depth = 0) => depth > 8 ? [] : entries2.slice(0, Math.max(0, remaining)).flatMap((entry) => {
    if (remaining-- <= 0 || !isRecord(entry)) return [];
    const label = text(entry.label, locale) ?? optionalString(entry.value) ?? "Group";
    const description = text(entry.description, locale);
    const common = { label, ...description ? { description } : {} };
    if (Array.isArray(entry.children)) {
      const children = visit(entry.children, depth + 1);
      return children.length ? [{ ...common, children }] : [];
    }
    if (typeof entry.value !== "string" || values.has(entry.value)) return [];
    values.add(entry.value);
    return [{ ...common, value: entry.value }];
  });
  return visit(entries);
}
function widgetTreeLeaves(nodes) {
  return nodes.flatMap((node) => node.children ? widgetTreeLeaves(node.children) : typeof node.value === "string" ? [{ value: node.value, label: node.label, ...node.description ? { description: node.description } : {} }] : []);
}
function widgetOptionState(name, declaration, value, locale) {
  const decl = isRecord(declaration) ? declaration : {};
  const type = widgetOptionType(decl.type);
  const tree = type === "tree" ? optionTree(Array.isArray(decl.options) ? decl.options : [], locale) : void 0;
  const choices = tree ? widgetTreeLeaves(tree) : Array.isArray(decl.options) ? decl.options.flatMap((choice) => isRecord(choice) && typeof choice.value === "string" ? [{
    value: choice.value,
    label: text(choice.label, locale) ?? choice.value,
    ...text(choice.description, locale) ? { description: text(choice.description, locale) } : {}
  }] : []) : void 0;
  const state = {
    ...availability(decl, locale),
    name,
    type,
    label: text(decl.label, locale) ?? titleCase(name),
    attribute: widgetOptionAttribute(name, decl),
    value: widgetOptionValue(value),
    ...isBooleanOption(type) && decl.attribute !== false && decl.inverted === true ? { inverted: true } : {},
    description: text(decl.description, locale),
    placeholder: text(decl.placeholder, locale),
    min: isTemporalOption(type) ? optionalString(decl.min) : optionalNumber(decl.min),
    max: isTemporalOption(type) ? optionalString(decl.max) : optionalNumber(decl.max),
    step: optionalNumber(decl.step),
    pattern: optionalString(decl.pattern),
    minlength: optionalNumber(decl.minlength),
    maxlength: optionalNumber(decl.maxlength),
    swatches: Array.isArray(decl.swatches) ? decl.swatches.filter((swatch) => typeof swatch === "string") : void 0,
    media: type === "media" && (decl.media === "image" || decl.media === "audio" || decl.media === "video") ? decl.media : void 0,
    accept: type === "media" ? optionalString(decl.accept) : void 0,
    multiple: type === "tree" || type === "select" && decl.multiple === true || void 0,
    choices,
    tree,
    selector: type === "reference" ? optionalString(decl.selector) : void 0,
    excludeSelf: type === "reference" && typeof decl.excludeSelf === "boolean" ? decl.excludeSelf : void 0,
    group: optionalString(decl.group),
    unit: optionalString(decl.unit),
    steps: isNumberOption(type) && Array.isArray(decl.steps) ? [...new Set(decl.steps.filter((step) => optionalNumber(step) !== void 0))].sort((a, b) => a - b) : void 0,
    readOnly: decl.readOnly === true || void 0
  };
  return Object.fromEntries(Object.entries(state).filter(([, item]) => item !== void 0));
}
function widgetActionState(name, declaration, locale) {
  const decl = isRecord(declaration) ? declaration : {};
  const description = text(decl.description, locale);
  const confirm = text(decl.confirm, locale);
  return {
    name,
    label: text(decl.label, locale) ?? titleCase(name),
    ...description ? { description } : {},
    ...availability(decl, locale),
    ...typeof decl.group === "string" ? { group: decl.group } : {},
    ...typeof decl.buttonGroup === "string" ? { buttonGroup: decl.buttonGroup } : {},
    ...typeof decl.icon === "string" ? { icon: decl.icon } : {},
    ...decl.intent === "default" || decl.intent === "danger" ? { intent: decl.intent } : {},
    ...confirm?.trim() ? { confirm } : decl.confirm !== void 0 ? { disabled: true } : {},
    ...decl.type === "file" ? {
      type: "file",
      ...typeof decl.accept === "string" ? { accept: decl.accept } : {},
      ...decl.multiple === true ? { multiple: true } : {}
    } : { type: "button" }
  };
}
function widgetActionAvailable(action, current) {
  return !current.hidden && !current.disabled && current.name === action.name && current.type === action.type && current.confirm === action.confirm && current.accept === action.accept && current.multiple === action.multiple;
}
function widgetOptionAttributeValue(type, value, multiple = false, inverted = false) {
  if (isBooleanOption(type)) return value === !inverted ? "" : null;
  if (value === null || value === "") return null;
  if (type === "object" || type === "array" || type === "tree" || type === "select" && multiple) return JSON.stringify(value);
  return String(value);
}
function widgetDeclarations(widget) {
  try {
    const options = widget.options;
    return isRecord(options) ? options : {};
  } catch {
    return {};
  }
}
function widgetControls(widget) {
  const blank = () => /* @__PURE__ */ Object.create(null);
  const fields = blank(), buttons = blank(), permissions = blank(), groups = blank();
  const seen = /* @__PURE__ */ new Set();
  let order = 0;
  function add(name, raw, group) {
    if (!name || !isRecord(raw) || "controls" in raw) return;
    if (seen.has(name)) {
      delete fields[name];
      delete buttons[name];
      delete permissions[name];
      return;
    }
    seen.add(name);
    if (raw.permission === true) {
      if (!isBooleanOption(raw.type) || raw.inverted) return;
      const declaration = widgetOptionDeclaration(widget, name, raw);
      if (isRecord(declaration) && declaration.attribute !== false) permissions[name] = declaration;
      return;
    }
    const button = raw.type === "button" || raw.type === "file";
    if (!button && raw.type !== void 0 && !widgetOptionTypes.includes(raw.type)) return;
    const target = button ? buttons : fields;
    target[name] = { ...raw, group, order: order++ };
  }
  try {
    for (const [name, raw] of Object.entries(widgetDeclarations(widget))) {
      if (isRecord(raw) && "controls" in raw) {
        if (!name || !isRecord(raw.controls) || raw.type !== void 0) continue;
        groups[name] = { open: raw.open, label: raw.label, description: raw.description, order: order++ };
        for (const [key, entry] of Object.entries(raw.controls)) add(key, entry, name);
      } else add(name, raw);
    }
    return { fields, buttons, permissions, groups };
  } catch {
    return { fields: blank(), buttons: blank(), permissions: blank(), groups: blank() };
  }
}
function widgetOptionDeclaration(widget, name, declaration) {
  if (!isRecord(declaration) || typeof declaration.attribute === "string" || declaration.attribute === false) return declaration;
  let properties;
  try {
    properties = widget.constructor.elementProperties;
  } catch {
    return declaration;
  }
  const property = properties instanceof Map ? properties.get(name) : void 0;
  if (!isRecord(property)) return declaration;
  if (typeof property.attribute === "string" || property.attribute === false) return { ...declaration, attribute: property.attribute };
  return property.state === true ? { ...declaration, attribute: false } : declaration;
}
function currentOptionValue(widget, option) {
  if (option.inverted && option.attribute !== null) return !widget.hasAttribute(option.attribute);
  try {
    const value = widget[option.name];
    if (value !== void 0 || option.attribute === null) return widgetOptionValue(value);
    const raw = widget.getAttribute(option.attribute);
    if (isBooleanOption(option.type)) return raw !== null;
    if (raw === null) return null;
    if (isNumberOption(option.type)) return widgetOptionValue(Number(raw));
    if (option.type === "object" || option.type === "array" || option.multiple) return widgetOptionValue(JSON.parse(raw));
    return raw;
  } catch {
    return null;
  }
}
function readWidgetOption(widget, name, raw, locale) {
  const declaration = widgetOptionDeclaration(widget, name, raw);
  const option = widgetOptionState(name, declaration, null, locale);
  option.value = currentOptionValue(widget, option);
  return option;
}
function validWidgetNumber(option, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const continuousRange = option.type === "range" && !option.steps?.length;
  const min = typeof option.min === "number" ? option.min : continuousRange || option.type === "duration" ? 0 : void 0;
  const max = typeof option.max === "number" ? option.max : continuousRange ? 100 : void 0;
  if (min !== void 0 && value < min || max !== void 0 && value > max) return false;
  if (option.steps?.length) return option.steps.includes(value);
  const step = option.step ?? (continuousRange ? 1 : 0);
  const increments = step > 0 ? (value - (min ?? 0)) / step : 0;
  return Math.abs(increments - Math.round(increments)) < 1e-7;
}
function validWidgetOptionValue(option, value, widget) {
  if (value === null || value === "") return true;
  if (isBooleanOption(option.type)) return typeof value === "boolean";
  if (isNumberOption(option.type)) return validWidgetNumber(option, value);
  if (option.type === "reference") return typeof value === "string" && Boolean(option.choices?.some((choice) => choice.value === value));
  if (["select", "tree", "radio", "segmented"].includes(option.type)) {
    const retained = option.type === "tree" ? currentOptionValue(widget, option) : null;
    const valid = (item) => typeof item === "string" && (option.type === "tree" ? Boolean(option.choices?.some((choice) => choice.value === item)) || Array.isArray(retained) && retained.includes(item) : !option.choices?.length || option.choices.some((choice) => choice.value === item));
    return option.multiple ? Array.isArray(value) && value.every(valid) : valid(value);
  }
  if (option.type === "array") return Array.isArray(value);
  if (option.type === "object") return isRecord(value);
  if (typeof value !== "string" || option.minlength !== void 0 && value.length < option.minlength || option.maxlength !== void 0 && value.length > option.maxlength) return false;
  if (isTemporalOption(option.type) || option.type === "email" || option.type === "url" || option.pattern) {
    const input = widget.ownerDocument.createElement("input");
    input.type = option.type;
    if (option.pattern) input.pattern = option.pattern;
    if (option.min !== void 0) input.min = String(option.min);
    if (option.max !== void 0) input.max = String(option.max);
    if (option.step !== void 0) input.step = String(option.step);
    input.value = value;
    return !!input.value && input.checkValidity();
  }
  return true;
}
function widgetReferenceOption(widget, option, root, isWidget, identityRoot = root) {
  if (option.type !== "reference") return option;
  const ids = /* @__PURE__ */ new Map();
  identityRoot.querySelectorAll("[id]").forEach((element) => {
    if (element.id) ids.set(element.id, (ids.get(element.id) ?? 0) + 1);
  });
  try {
    const choices = Array.from(root.querySelectorAll(option.selector ?? "*")).flatMap((element) => {
      if (!isWidget(element) || !element.id || ids.get(element.id) !== 1 || option.excludeSelf !== false && element === widget) return [];
      const title = element.getAttribute("aria-label") || element.getAttribute("title") || element.localName;
      return [{ value: element.id, label: `${title} #${element.id}` }];
    });
    return { ...option, choices, ...typeof option.value === "string" && option.value && !choices.some((choice) => choice.value === option.value) ? { referenceMissing: true } : {} };
  } catch {
    return { ...option, choices: [], disabled: "Invalid reference selector" };
  }
}
function widgetActionRows(actions) {
  const rows = [];
  for (const action of actions) {
    const row = rows.at(-1);
    if (action.buttonGroup && row?.[0].buttonGroup === action.buttonGroup) row.push(action);
    else rows.push([action]);
  }
  return rows;
}
function widgetMethod(widget, declaration) {
  try {
    const method = typeof declaration === "string" ? widget[declaration] : declaration;
    return typeof method === "function" ? method : void 0;
  } catch {
    return void 0;
  }
}
export {
  acceptsWidgetFile,
  formatDuration as formatWidgetDuration,
  isBooleanOption,
  isNumberOption,
  isRecord,
  isTemporalOption,
  localizedText,
  parseDuration as parseWidgetDuration,
  readWidgetOption,
  validWidgetNumber,
  validWidgetOptionValue,
  widgetActionAvailable,
  widgetActionRows,
  widgetActionState,
  widgetControls,
  widgetDeclarations,
  widgetMethod,
  widgetOptionAttribute,
  widgetOptionAttributeValue,
  widgetOptionDeclaration,
  widgetOptionGroupState,
  widgetOptionState,
  widgetOptionType,
  widgetOptionTypes,
  widgetOptionValue,
  widgetReferenceOption,
  widgetTreeLeaves
};
