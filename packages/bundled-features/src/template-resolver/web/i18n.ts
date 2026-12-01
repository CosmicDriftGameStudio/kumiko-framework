// Default translation bundle for the text-block editor. textBlocksClient()
// hangs it into the LocaleProvider as a fallback bundle — apps override
// individual keys via mergeTranslations at the createKumikoApp level.
//
// Keys follow `template-resolver.editor.<slug>`.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "template-resolver.systemPlaceholder.tenantName": "Company name",
    "template-resolver.systemPlaceholder.signature": "Signature",
    "template-resolver.systemPlaceholder.imprint": "Imprint",
    "template-resolver.systemPlaceholder.unsubscribeUrl": "Unsubscribe link",
    "template-resolver.systemPlaceholder.page": "Page number",
    "template-resolver.systemPlaceholder.pages": "Page count",
    "template-resolver.systemPlaceholder.companyAddress": "Address",
    "template-resolver.systemPlaceholder.companyPhone": "Phone",
    "template-resolver.systemPlaceholder.companyEmail": "Email",
    "template-resolver.systemPlaceholder.companyWebsite": "Website",
    "template-resolver.systemPlaceholder.companyRegister": "Commercial register",
    "template-resolver.systemPlaceholder.companyVatId": "VAT ID",
    "template-resolver.systemPlaceholder.companyManagement": "Management",
    "template-resolver.systemPlaceholder.companyBank": "Bank",
    "template-resolver.systemPlaceholder.companyIban": "IBAN",
    "template-resolver.systemPlaceholder.companyBic": "BIC",
    "template-resolver.documentEditor.button": "Button",
    "template-resolver.documentEditor.buttonDefaultText": "Confirm",
    "template-resolver.documentEditor.buttonTarget": "Button target",
    "template-resolver.documentEditor.buttonText": "Button text",
    "template-resolver.documentEditor.cancel": "Cancel",
    "template-resolver.documentEditor.divider": "Divider",
    "template-resolver.documentEditor.heading3": "Heading 3",
    "template-resolver.documentEditor.image": "Image",
    "template-resolver.documentEditor.imageBlock": "Image · inline",
    "template-resolver.documentEditor.imageAlt": "Alt text (optional)",
    "template-resolver.documentEditor.insert": "Insert",
    "template-resolver.documentEditor.insertPlaceholder": "Placeholder",
    "template-resolver.documentEditor.invalidImageAlt": "The alt text must not contain < or >.",
    "template-resolver.documentEditor.invalidLink":
      "This link target is not allowed. Use https, http, mailto, tel, a relative path or a placeholder.",
    "template-resolver.documentEditor.invalidResourceKey": "This resource key is not valid.",
    "template-resolver.documentEditor.link": "Link",
    "template-resolver.documentEditor.linkHref": "Link target",
    "template-resolver.documentEditor.linkHrefPlaceholder": "https://",
    "template-resolver.documentEditor.noVariables": "No matching variables are available here.",
    "template-resolver.documentEditor.pageBreak": "Page break",
    "template-resolver.documentEditor.align": "Align",
    "template-resolver.documentEditor.alignLeft": "Left",
    "template-resolver.documentEditor.alignCenter": "Centered",
    "template-resolver.documentEditor.alignRight": "Right",
    "template-resolver.documentEditor.alignJustify": "Justified",
    "template-resolver.documentEditor.repeatBarList": "Repeat · {list}",
    "template-resolver.documentEditor.repeatHeader": "Repeat header row",
    "template-resolver.documentEditor.paragraph": "Paragraph",
    "template-resolver.documentEditor.paragraphStyle": "Paragraph style",
    "template-resolver.documentEditor.placeholder": "Write your text…",
    "template-resolver.documentEditor.removeLink": "Remove link",
    "template-resolver.documentEditor.repeat": "Repeat",
    "template-resolver.documentEditor.repeatList": "List to repeat",
    "template-resolver.documentEditor.images": "Photos",
    "template-resolver.documentEditor.imagesVariable": "Photos from",
    "template-resolver.documentEditor.steps": "Steps",
    "template-resolver.documentEditor.stepsVariable": "Current step from",
    "template-resolver.documentEditor.stepsList": "Steps, separated by commas (value=label)",
    "template-resolver.documentEditor.stepsDefault":
      "reported=Reported, investigating=Investigating, resolved=Resolved",
    "template-resolver.documentEditor.invalidSteps":
      "Enter 1 to 8 different steps; values use letters, digits, - and _.",
    "template-resolver.documentEditor.resourceKey": "Resource key",
    "template-resolver.documentEditor.table": "Table",
    "template-resolver.editor.titleLabel": "Title",
    "template-resolver.folder.legal": "Legal",
    "template-resolver.folder.marketing": "Marketing",
    "template-resolver.folder.page": "Pages",
    "template-resolver.nav.content": "Content",
    "template-resolver.editor.contentLabel": "Content",
    "template-resolver.editor.save": "Save",
    "template-resolver.editor.saving": "Saving…",
    "template-resolver.editor.created": "Created.",
    "template-resolver.editor.saved": "Saved.",
    "templateResolver.errors.document.imagesBlockPdfOnly":
      "Photo blocks are only allowed in PDF documents.",
    "templateResolver.errors.document.printStylePdfOnly":
      "Print styling (fonts, colors, spacing, frames) is only allowed in PDF documents.",
    "templateResolver.errors.template_not_tenant_editable": "You may not edit this template.",
    "templateResolver.errors.template_already_active": "Nothing to publish, no open draft.",
    "templateResolver.errors.layout_not_published": "Publish the layout first.",
    "templateResolver.errors.template_resource_not_found": "Template not found.",
    "templateResolver.errors.invalid_meta": "The template settings are invalid.",
    "templateResolver.errors.unknown_placeholder": "The template uses an unknown placeholder.",
    "templateResolver.errors.missing_required_placeholder": "A required placeholder is missing.",
    "templateResolver.errors.document.frameNotTopLevel":
      "A frame must sit directly in the document body, not inside another block or a layout region.",
    "templateResolver.errors.document.frameOutsidePage":
      "The frame “{detail}” extends past the largest supported paper size.",
    "templateResolver.errors.document.tooManyTags": "The body has more than {detail} HTML tags.",
    "templateResolver.errors.document.nestedTooDeep": "Elements nest deeper than {detail} levels.",
    "templateResolver.errors.document.buttonHrefNotPlaceholder":
      "The button target “{detail}” must be a placeholder.",
    "templateResolver.errors.document.disallowedLinkHref":
      "Link target “{detail}” is not allowed; use https, http, mailto, tel, a relative path or a placeholder.",
    "templateResolver.errors.document.relativeLinkWithoutBase":
      "Link target “{detail}” is relative, but mails and PDF documents have no base address; use an absolute https link.",
    "templateResolver.errors.document.documentRequiresHtmlFormat":
      "This template kind requires the html format, got “{detail}”.",
    "templateResolver.errors.document.layoutRequiresMjmlFormat":
      "Mail layouts require the mjml format, got “{detail}”.",
    "templateResolver.errors.document.layoutInvalidStructure":
      "The layout may only contain the header, content, signature and footer regions: {detail}.",
    "templateResolver.errors.document.layoutMissingContentSlot":
      "The layout needs its content slot: {detail}.",
    "templateResolver.errors.document.layoutSourceSystemOnly":
      "Only system layouts may use {detail} source; use the structured html layout.",
    "templateResolver.errors.template.targetExists":
      "A template for locale “{detail}” already exists; overwrite it explicitly to replace it.",
    "templateResolver.warnings.resourceNotUploaded": "Image not uploaded: {detail}",
    "templateResolver.checks.resourcesResolved": "All images are available",
    "templateResolver.checks.textPresent": "A plain-text version is present",
    "templateResolver.checks.sizeUnderCap": "The mail is within the 10 MiB size limit",
    "templateResolver.checks.requiredPlaceholders": "All required placeholders are used",
    "templateResolver.errors.preview.renderFailed": "The preview could not be rendered.",
    "templateResolver.errors.patch.printStyleNotAllowed":
      "Fonts, sizes, colors, spacing, borders and backgrounds are only available in PDF templates, not in {kind}.",
    "templateResolver.errors.patch.textOrRunsRequired":
      "Give either text or runs, not both and not neither.",
    "templateResolver.errors.patch.invalidTable": "The table is not valid: {problem}.",
    "templateResolver.errors.patch.invalidRepeatVariable":
      "The name {each} is not a valid list variable for a repeat row.",
    "templateResolver.errors.patch.tooManyBlocks":
      "The body may have at most {max} blocks, including the ones inside frames.",
    "templateResolver.errors.patch.regionRequired":
      "A PDF layout is edited one region at a time; set region to header, signature or footer.",
    "templateResolver.errors.patch.regionNotAllowed":
      "A region only applies to PDF layouts, not to {kind}.",
    "templateResolver.errors.patch.layoutExists": "A layout with the slug {slug} already exists.",
    "templateResolver.errors.patch.variantsNotEnabled":
      "Variants are not enabled for the template {slug}.",
    "templateResolver.errors.patch.variantExists": "A variant with the slug {slug} already exists.",
    "templateResolver.errors.patch.variantNameInvalid":
      "The short name must be lowercase letters, digits and dashes; give one or change the title.",
    "templateResolver.errors.patch.variablesInheritedFromBase":
      "A variant uses the variables of its base template {slug}; change them there.",
    "templateResolver.errors.patch.invalidVariantOf":
      "The variant must belong to the base template in its slug.",
    "templateResolver.errors.variantUnknown": "The variant {variant} does not exist.",
    "templateResolver.errors.template.reservedLayoutSlug":
      "The prefix {prefix} is reserved for tenant layouts.",
    "templateResolver.errors.patch.emptyFormat": "Give at least one of align, style or textStyle.",
    "templateResolver.errors.patch.unknownBlock":
      "The block {blockId} does not exist in the template.",
    "templateResolver.errors.patch.blockRemoved":
      "The block {blockId} was already removed by an earlier step.",
    "templateResolver.errors.patch.textNotFound": "The text {find} was not found in the block.",
    "templateResolver.errors.patch.textAmbiguous":
      "The text {find} occurs {count} times in the block; use a longer text.",
    "templateResolver.errors.patch.textSpansFormatting":
      "The text {find} crosses a formatting change in the block; replace each formatted part on its own.",
    "templateResolver.errors.patch.placeholderNotReplaceable":
      "The placeholder {find} cannot be replaced as text; set the text around it with another operation or remove the block.",
    "templateResolver.errors.patch.blockNotAllowed":
      "The block type {type} is not available in {kind} templates.",
    "templateResolver.errors.patch.bleedNotAllowed":
      "An image can only run to the paper edge (bleed) in the header or footer of a PDF layout, not in {kind}.",
    "templateResolver.errors.patch.blockTypeMismatch":
      "This step needs a {expected} block, but the block is a {actual}.",
    "templateResolver.errors.patch.invalidResourceKey": "The image key {resource} is not valid.",
    "templateResolver.errors.patch.invalidButtonHref":
      "A button target must be a placeholder in double curly braces.",
    "templateResolver.errors.patch.invalidVariableName": "The variable name {name} is not valid.",
    "templateResolver.errors.patch.invalidVariableDefinition":
      "The definition of the variable {name} is not valid.",
    "templateResolver.errors.patch.invalidDocument":
      "The change would produce an invalid document.",
    "templateResolver.errors.patch.invalidMetaKey": "The meta key {key} is not allowed.",
    "templateResolver.errors.patch.variablesDeclaredByFeature":
      "The variables of {slug} are fixed by the application and cannot be changed.",
    "templateResolver.errors.patch.requiredPlaceholderRemoved":
      "The change removes required placeholders: {names}",
    "templateResolver.errors.testMail.noChannel":
      "No email channel is set up, so no test mail can be sent.",
    "templateResolver.errors.testMail.noAddress":
      "Your account has no email address to send the test mail to.",
    "templateResolver.errors.testMail.failed": "The test mail could not be sent.",
    "templateResolver.errors.resource.tooLarge": "The image is too large.",
    "templateResolver.errors.resource.sourceUnreadable":
      "A file of the source template could not be read, so nothing was copied.",
    "templateResolver.errors.resource.unsupportedImage":
      "This file is not a supported image. Use PNG, JPEG, WebP or GIF.",
    "templateResolver.errors.template.systemResourcesNeedSystemTenant":
      "Resource files of system templates can only be imported or exported by a user of the system tenant.",
    "templateResolver.errors.template.bundleLocalesDiffer":
      "The locales of this template differ in content format or variables, so they cannot be exported as one bundle.",
    "templateResolver.errors.collection.kindNotAllowed":
      "“{detail}” templates are written through their own editor, not through a collection.",
    "templateResolver.errors.noSystemTemplate": "There is no active system template to reset to.",
    "templateResolver.errors.noDraft": "There is no draft to discard.",
    "templateResolver.errors.systemOnlyTemplate":
      "Only the platform maintains this template; it cannot be overridden per tenant.",
    "templateResolver.errors.textBlockCodeManaged":
      "This text block is maintained centrally and cannot be edited here.",
    "templateResolver.errors.templateNotTenantEditable":
      "Only the platform may edit this template.",
    "templateResolver.overview.lockedOverride":
      "Own version stored but not delivered: the template is not unlocked for tenants.",
    "templateResolver.errors.template.invalidMeta": "The template settings are invalid.",
    "templateResolver.errors.template.meta.subject.required": "The subject is missing.",
    "templateResolver.errors.template.meta.subject.invalid":
      "The subject is invalid (at most 200 characters, no line breaks).",
    "templateResolver.errors.template.meta.previewText.required": "The preview text is missing.",
    "templateResolver.errors.template.meta.previewText.invalid":
      "The preview text is invalid (at most 200 characters, no line breaks).",
    "templateResolver.errors.template.meta.senderName.required": "The sender name is missing.",
    "templateResolver.errors.template.meta.senderName.invalid":
      "The sender name is invalid (at most 80 characters, no line breaks).",
    "templateResolver.errors.template.meta.replyTo.required": "The reply-to address is missing.",
    "templateResolver.errors.template.meta.replyTo.invalid":
      "The reply-to address is not a valid email address.",
    "templateResolver.errors.template.meta.layoutSlug.required": "The layout is missing.",
    "templateResolver.errors.template.meta.layoutSlug.invalid": "The chosen layout is invalid.",
    "templateResolver.errors.template.meta.fileName.required": "The file name is missing.",
    "templateResolver.errors.template.meta.fileName.invalid":
      "The file name is invalid: no slashes, quotes, semicolons or two dots in a row.",
    "templateResolver.errors.template.unknownPlaceholders": "Unknown placeholders: {detail}",
    "templateResolver.errors.template.missingRequiredPlaceholders":
      "Required placeholders are not used: {detail}",
    "templateResolver.errors.document.embeddedContent":
      "<{detail}> elements are not allowed in template bodies.",
    "templateResolver.errors.document.unsafeAttributeValue":
      "The attribute value “{detail}” must not contain < or >.",
    "templateResolver.errors.document.eventHandlerAttribute":
      "Inline event handler “{detail}” is not allowed.",
    "templateResolver.errors.document.externalImageSource":
      "Images must reference an uploaded resource; image source “{detail}” is not allowed.",
    "templateResolver.errors.document.imageWithoutResource":
      "Images must reference an uploaded resource.",
    "templateResolver.errors.document.invalidReferenceName": "“{detail}” is not a valid name.",
    "templateResolver.errors.document.scriptElement":
      "<script> elements are not allowed in template bodies.",
    "templateResolver.errors.attachment.unsupportedType":
      "Attachments must be a PDF, PNG or JPEG file.",
    "templateResolver.errors.attachment.limit": "A template can have at most {max} attachments.",
    "templateResolver.errors.attachment.invalid":
      "The attachment needs a template, a key and a valid file name.",
    "templateResolver.errors.attachment.pdfTemplateMissing":
      "There is no PDF template “{slug}” for this tenant or the system.",
    "template-resolver.documentEditor.htmlSource": "HTML source",
    "template-resolver.documentEditor.removeBlock": "Remove block",
    "template-resolver.documentEditor.list": "List",
    "template-resolver.documentEditor.more": "More",
    "template-resolver.documentEditor.showHtml": "HTML",
    "template-resolver.documentEditor.underline": "Underline",
    "template-resolver.editor.saveFailed": "Save failed.",
    "template-resolver.editor.networkError": "Network error while saving.",
    "template-resolver.editor.loading": "Loading current version…",
    "template-resolver.editor.loadFailed": "Could not load block",
    "template-resolver.editor.create": "Create",
    "template-resolver.editor.newEntry": "New entry",
    "template-resolver.editor.newEntryTitle": "New {label}",
    "template-resolver.editor.slugLabel": "Slug",
    "template-resolver.editor.slugInvalid":
      "Use lowercase letters, digits and dashes only; start with a letter or digit.",
    "templateResolver.errors.collection.slugExists":
      "An entry with the slug “{detail}” already exists. Pick another one.",
    "template-resolver.editor.readOnly": "Read-only. Your role does not allow changes here.",
    "template-resolver.editor.codeManaged":
      "This text is maintained centrally and cannot be edited here.",
    "template-resolver.editor.infoEdit":
      "Edit the title and the content. The preview shows it with example values for the placeholders.",
    "template-resolver.editor.infoPreview":
      "This is how the text looks with the example values, including changes you have not saved yet.",
    "template-resolver.editor.localeLabel": "Language",
    "template-resolver.editor.railDetails": "Entry",
    "template-resolver.editor.railExamples": "Example values",
    "template-resolver.editor.infoPreviewPlain":
      "Preview of the unsaved state, as the page shows it. The site's header and footer are not included.",
    "template-resolver.preview.frameTitle": "Text preview",
    "template-resolver.editor.railPlaceholders": "Placeholders",
    "template-resolver.editor.railPlaceholdersHint": "These names can be used in the text.",
  },
};
