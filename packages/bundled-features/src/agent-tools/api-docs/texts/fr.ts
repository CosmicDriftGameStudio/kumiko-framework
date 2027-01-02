import type { ApiDocsTexts } from "./types.ts";

export const frApiDocsTexts = {
  text: {
    "overview.title": "Premiers pas",
    "overview.description": "Ce qu'il vous faut et vos premiers appels à l'API HTTP.",
    "overview.intro":
      "Chaque appel est un POST avec un corps JSON. `type` nomme l'appel, `payload` contient ses champs.",
    "overview.endpoints.heading": "Adresses",
    "overview.endpoints.query": "Lit des données. Ne modifie jamais rien.",
    "overview.endpoints.write":
      "Modifie des données : créer, mettre à jour, supprimer ou une action précise.",
    "overview.endpoints.batch": "Exécute plusieurs appels d'écriture ensemble : tous ou aucun.",
    "overview.endpoints.queryBatch":
      "Exécute plusieurs lectures dans une seule requête. Chacune est vérifiée séparément, un échec n'affecte pas les autres.",
    "overview.auth.heading": "Compte",
    "overview.auth.body":
      "Envoyez un jeton d'API dans l'en-tête `Authorization` sous la forme `Bearer <token>`. Les requêtes avec jeton n'ont besoin ni de cookie ni de jeton CSRF. Le jeton fixe aussi le compte dans lequel la requête s'exécute, vous n'envoyez donc jamais d'ID de compte ou de tenant.\n\nUn frontend de navigateur se connecte à la place : `POST /api/auth/login` avec `email` et `password` pose le cookie de session `kumiko_auth` (HttpOnly) et le cookie `kumiko_csrf`, lisible par les scripts. Si l'utilisateur a un second facteur, la réponse est `{ mfaRequired: true, challengeToken }` et ne pose aucun cookie ; envoyez `{ challengeToken, code }` à `POST /api/auth/mfa/verify`, qui pose alors les deux cookies. `{ mfaSetupRequired: true, preauthSetupToken }` signifie que l'utilisateur doit d'abord configurer un second facteur ; commencez par `POST /api/auth/mfa/preauth-enable-start` et envoyez `preauthSetupToken` et `accountLabel` (l'adresse e-mail saisie). Les méthodes de connexion disponibles dépendent de la configuration de l'application. Le navigateur envoie le cookie de session à chaque appel. Copiez la valeur de `kumiko_csrf` dans l'en-tête `X-CSRF-Token` à chaque écriture ; si elle manque ou ne correspond pas, la réponse est 403 `csrf_token_mismatch`. Avec des cookies sécurisés (`auth.secureCookies`, activés par défaut avec `NODE_ENV=production`) et sans `cookieDomain`, les deux noms de cookie portent le préfixe `__Host-`. Lisez d'abord le cookie CSRF sous le nom `__Host-kumiko_csrf`, puis repliez-vous sur `kumiko_csrf`. Le serveur refuse aussi, avec 403 `origin_not_allowed`, les requêtes à cookie qui modifient des données et viennent d'un `Origin` étranger. Sont autorisées les entrées de `auth.allowedOrigins` (comparaison exacte, sans joker) ou, à défaut, l'origine publique de l'application et l'hôte propre de l'API. Si aucune origine publique n'est connue ou si `auth.unsafeSkipOriginCheck: true` est défini, il n'y a aucun contrôle d'origine et seul le jeton CSRF protège les écritures. Le serveur ne pose aucun en-tête CORS : un frontend sur une autre origine ne peut pas appeler l'API directement depuis le navigateur. Servez-le depuis la même origine, par exemple derrière un reverse proxy, ou appelez l'API avec un jeton depuis votre propre serveur.",
    "overview.body.heading": "Corps de la requête",
    "overview.body.body":
      "`type` est le nom de l'appel, par exemple `{exampleType}`. `payload` contient ses champs. `requestId` est facultatif, voir plus bas. Le payload peut être imbriqué sur {maxDepth} niveaux au maximum.",
    "overview.responses.heading": "Réponses",
    "overview.responses.success":
      "Une lecture réussie renvoie `data`. Une écriture réussie renvoie `isSuccess: true` et `data`.",
    "overview.responses.error":
      "En cas d'échec, le statut HTTP est 4xx ou 5xx et le corps contient `error`. Les appels d'écriture renvoient aussi `isSuccess: false`. Appuyez-vous sur `error.code` et le statut. `message` s'adresse aux personnes et peut changer.",
    "overview.errors.heading": "Codes d'erreur",
    "overview.errors.columns": "Code | Statut HTTP | Signification",
    "overview.versions.heading": "Versions et conflits",
    "overview.versions.body":
      "Chaque enregistrement a une `version`. Les appels avec le champ `version` utilisent celle que vous avez lue en dernier. Les appels sans ce champ n'en ont pas besoin. Si quelqu'un a modifié l'enregistrement entre-temps, l'appel échoue avec 409 `version_conflict`. Relisez l'enregistrement, vérifiez la modification et envoyez-la avec la nouvelle version.",
    "overview.lists.heading": "Listes",
    "overview.lists.intro":
      "Les appels qui se terminent par `:list` renvoient des listes et acceptent ces champs :",
    "overview.lists.columns": "Champ | Type | Description",
    "overview.lists.response":
      "La réponse contient `rows` et `nextCursor`. Pour la page suivante, envoyez `nextCursor` comme `cursor`. Sur la dernière page, `nextCursor` vaut `null`.",
    "overview.batch.heading": "Lots",
    "overview.batch.body":
      "`POST /api/batch` prend `commands`, une liste d'appels d'écriture `{ type, payload }`. Ils s'exécutent dans une transaction : si l'un échoue, aucun n'a d'effet. La réponse contient alors `isSuccess: false`, l'`error` et `failedIndex`, la position de l'appel en échec comptée à partir de 0. `POST /api/query-batch` prend `queries`, une liste de 1 à 50 appels de lecture `{ type, payload }`. La réponse contient `results` dans le même ordre, chacun avec `data` ou `error`.",
    "overview.retry.heading": "Réessayer sans risque",
    "overview.retry.body":
      "Envoyez un `requestId` avec les appels d'écriture et de lot, une chaîne quelconque unique par modification. Si la connexion coupe, renvoyez le même appel avec le même `requestId` dans les {minutes} minutes : vous recevez le premier résultat et la modification ne s'exécute pas deux fois.",
    "tokens.title": "Jeton, erreurs et listes",
    "tokens.description":
      "Créez un jeton pour {appName}, choisissez ses droits et consultez les erreurs et les listes.",
    "tokens.intro":
      "Un jeton d'API permet à un script ou à un autre programme d'appeler l'API de {appName} en votre nom. Ses droits décident des données qu'il peut lire ou modifier.",
    "tokens.create.heading": "Créer un jeton",
    "tokens.create.step1": "Ouvrez {menuPath}.",
    "tokens.create.step2": "Choisissez **{createLabel}**.",
    "tokens.create.step3":
      "Saisissez un nom et indiquez pendant combien de jours le jeton est valable. Choisissez ensuite un niveau sur la ligne de chaque domaine : Aucun accès, Lire ou Lire et modifier. Seuls les niveaux que votre rôle autorise sont proposés. Créez le jeton. Si la page le demande, confirmez que c'est bien vous.",
    "tokens.create.step4":
      "Copiez le jeton. Il commence par `kpat_` et n'est affiché qu'une seule fois.",
    "tokens.expiry":
      "Un jeton expire après {defaultDays} jours si vous ne choisissez pas une autre durée, {maxDays} jours au maximum. Si l'application envoie des notifications, vous en recevez une {reminderDays} jours avant l'expiration.",
    "tokens.use.heading": "Utiliser le jeton",
    "tokens.use.body":
      "Envoyez le jeton dans l'en-tête `Authorization`. Les requêtes avec jeton n'ont besoin ni de cookie ni de jeton CSRF.",
    "tokens.scopes.heading": "Droits",
    "tokens.scopes.intro":
      "Sans choix, le jeton n'a pas accès à un domaine. Sinon, il y a deux niveaux, « Lire » et « Lire et modifier ». Le second autorise aussi tout ce que permet le premier. Le nom en police de code est celui qu'affiche la liste des jetons.",
    "tokens.scopes.columns": "Domaine | Niveau | Appels",
    "tokens.rateLimit.heading": "Limite de requêtes",
    "tokens.rateLimit":
      "Cette application autorise {max} appels par jeton par tranche de {windowSeconds} secondes ; la valeur par défaut est de {defaultMax} par tranche de {defaultWindowSeconds}. Au-delà, l'API répond 429 `pat_rate_limited`.",
    "tokens.revoke.heading": "Révoquer un jeton",
    "tokens.revoke.body":
      "Révoquez un jeton dans {menuPath} dès que vous ne l'utilisez plus. Un jeton agit toujours avec vos rôles actuels.",
    "tokens.security.heading": "Sécurité",
    "tokens.security.item1":
      "Traitez un jeton comme un mot de passe. Gardez-le dans un coffre à secrets, jamais dans le code, un dépôt, une app ou une page web, ni dans un log.",
    "tokens.security.item2":
      "Donnez à chaque script son propre jeton avec seulement les droits nécessaires.",
    "tokens.security.item3":
      "Révoquez les jetons que vous n'utilisez plus. Révoquez un jeton immédiatement s'il a pu fuiter.",
    "reference.description":
      "{scopeLabel} : chaque appel avec ses champs, un exemple et les erreurs possibles.",
    "reference.right": "Droit",
    "reference.endpoint": "Adresse",
    "reference.fields.columns": "Champ | Type | Obligatoire | Description",
    "reference.yes": "oui",
    "reference.no": "non",
    "reference.answers.heading": "Champs des réponses",
    "reference.answers.body":
      "Un appel d'écriture répond avec `isSuccess: true`, un appel de lecture non : vérifiez-y le statut HTTP. Ces champs figurent dans de nombreuses réponses :\n\n- `version` : compte les modifications d'un enregistrement. Vous la renvoyez aux appels qui la demandent.\n- `insertedAt`, `modifiedAt` : date de création et de dernière modification.\n- `insertedById`, `modifiedById` : l'utilisateur concerné.\n- `changes`, `previous` : ce que cet appel a modifié, et l'enregistrement d'avant.\n- `data.kind` valant `save` ou `delete`, `isNew`, `entityName`, `claimedFileRefIds` dans la réponse d'un appel d'écriture : internes, vous pouvez les ignorer.",
    "reference.noFields": "Cet appel ne prend aucun champ.",
    "reference.exampleRequest": "Exemple de requête",
    "reference.exampleResponse": "Exemple de réponse",
    "reference.status": "Statut : {status}",
    "events.title": "Événements webhook",
    "events.description":
      "Événements webhook : quand ils sont envoyés et ce que contient leur charge utile.",
    "events.intro":
      "Un événement webhook informe votre système qu'une chose a changé. Chaque événement a un nom, une version et une charge utile.",
    "events.delivery.heading": "Livraison",
    "events.versions.heading": "Versions",
    "events.versions.body":
      "Chaque événement a son propre numéro de version. Il n'augmente que si un champ est supprimé, renommé ou change de type. Si un champ s'ajoute, il reste le même. Ignorez donc les champs que vous ne connaissez pas.",
    "events.list.heading": "Événements",
    "events.version": "Version de l'événement",
    "events.fields.columns": "Champ | Type | Toujours présent | Description",
    "events.list.intro":
      "Chaque événement est présenté avec ses champs et un exemple. Les deux ne montrent que la charge utile, sans les données de livraison.",
    "events.example": "Exemple de `data`",
    "events.noFields": "Cet événement ne contient aucun champ.",
    "events.entity.created": "Un enregistrement de type {entity} a été créé.",
    "events.entity.updated": "Un enregistrement de type {entity} a été modifié.",
    "events.entity.deleted": "Un enregistrement de type {entity} a été supprimé.",
    "overview.need.heading": "Ce qu'il vous faut",
    "overview.firstCall.heading": "Votre premier appel",
    "overview.failures.heading": "Quand un appel échoue",
    "overview.endpoints.columns": "Adresse | Ce qu'elle fait",
    "level.read": "Lire",
    "level.write": "Lire et modifier",
    "reference.tasks.columns": "Ce que vous voulez faire | Nom dans `type`",
    "reference.errors": "Erreurs possibles",
    "reference.moreErrors": "S'y ajoutent les erreurs de tous les appels",
    "reference.everyCall.heading": "Erreurs de tous les appels",
    "events.overview.columns": "Événement | Quand il est envoyé | ID dans `data`",
    "address.note":
      "Dans les exemples, remplacez {baseUrl} par l'adresse de votre installation et `$API_TOKEN` par votre jeton.",
    "overview.token":
      "Créez un jeton dans {menuPath} avec **{createLabel}**. Les étapes et les droits sont expliqués sous {tokensTitle}.",
    "overview.rights": "Votre jeton a besoin de ces droits : {rights}.",
    "overview.failures.body":
      "Un appel en échec répond avec un statut 4xx ou 5xx. Avec un 5xx, l'erreur vient de nous. `error.code` en donne la raison, par exemple :",
    "overview.noResponse":
      "Aucune réponse ? Renvoyez le même appel d'écriture avec le même `requestId` dans les {minutes} minutes, rien ne se produit alors deux fois.",
    "overview.allErrors": "Tous les codes d'erreur sont listés sous {tokensTitle}.",
    "tokens.create.warning":
      "Le jeton cesse de fonctionner si vous changez votre mot de passe ou quittez le compte. Pour un programme qui tourne en permanence, créez-le avec un utilisateur dédié.",
    "reference.requestId":
      "`requestId` est facultatif mais recommandé : utilisez-en un nouveau pour chaque appel. Sans réponse, renvoyez le même appel avec le même `requestId` dans les {minutes} minutes : vous recevez le premier résultat et rien ne se produit deux fois.",
    "reference.requestIdSecret":
      "La réponse de cet appel contient quelque chose qui n'est affiché qu'une fois. Ici, vous ne recevez donc de nouveau le premier résultat que pendant {seconds} secondes.",
    "reference.listCall":
      "Cet appel renvoie une liste et accepte les champs communs des listes, voir {tokensTitle}.",
  },
  errorMeanings: {
    validation_error:
      "Le payload ne correspond pas aux champs de l'appel. `details` nomme les champs. `unknown_field` n’apparaît que si la liste `fields` d’une requête de liste nomme un champ qu’elle ne peut pas renvoyer. Sinon, une clé inconnue dans `payload` est ignorée sans erreur, y compris en écriture : vérifiez l’orthographe.",
    unauthenticated: "Aucun identifiant valide n'a été envoyé.",
    missing_token: "L'en-tête `Authorization` est absent.",
    invalid_token: "Le jeton est inconnu, révoqué ou expiré.",
    ambiguous_auth:
      "La requête contenait un cookie de session et un jeton. N'envoyez que l'un des deux.",
    access_denied:
      "Il manque au jeton le droit pour cet appel, ou l'appel n'existe que dans l'app. Le droit nécessaire figure à la ligne « Droit » de chaque appel.",
    feature_disabled: "Cette fonction est désactivée ou ne fait pas partie de votre offre.",
    not_found: "L'enregistrement n'existe pas ou vous ne pouvez pas le voir.",
    conflict: "La modification est en conflit avec l'état actuel des données.",
    version_conflict:
      "L'enregistrement a changé après votre lecture. Relisez-le et réessayez avec la nouvelle `version`.",
    precondition_failed:
      "Un champ de l'enregistrement n'a plus la valeur attendue par la modification. Relisez l'enregistrement et réessayez.",
    record_locked: "Une autre modification verrouille l'enregistrement. Réessayez dans un instant.",
    idempotent_replay:
      "Un appel précédent a déjà enregistré cette modification, rien n'a été écrit deux fois. Traitez cela comme un succès. C'est rare : si vous répétez un appel avec le même `requestId`, vous recevez normalement la première réponse.",
    unique_violation: "Un enregistrement avec cette valeur existe déjà.",
    unprocessable:
      "Les données sont valides, mais une règle métier refuse la modification. `details.reason` nomme la règle.",
    unconfigured:
      "Un réglage nécessaire à cette fonction est encore vide. Configurez-le d'abord dans l'app, puis réessayez.",
    internal_error:
      "Erreur serveur inattendue. Après un appel d'écriture, vérifiez d'abord si la modification est arrivée. Sinon, réessayez plus tard.",
    member_read_timeout:
      "Une lecture sur le serveur a pris trop de temps et a été interrompue. Réessayez plus tard.",
    rate_limited:
      "Trop de requêtes. Attendez le nombre de secondes indiqué par l'en-tête `Retry-After`.",
    rate_limit_unavailable:
      "La limitation de débit est temporairement indisponible : l'appel a été refusé et rien n'a changé. Réessayez dans un instant.",
    pat_rate_limited:
      "Trop d'appels avec ce jeton. Attendez le nombre de secondes indiqué par l'en-tête `Retry-After`.",
  },
  listParameters: {
    changedSince:
      "Renvoie uniquement les lignes créées ou modifiées à cet instant ISO 8601 ou après.",
    cursor: "Position issue de `nextCursor` de la page précédente.",
    limit: "Lignes par page, {default} par défaut, au maximum {max}.",
    search: "Recherche plein texte dans les champs interrogeables.",
    sort: "Champ servant au tri.",
    sortDirection: "`asc` ou `desc`.",
    offset: "Nombre de lignes à ignorer. Pour paginer, préférez `cursor`.",
    totalCount: "Avec `true`, vous recevez aussi `total`, le nombre de lignes correspondantes.",
    includeDeleted:
      "Avec `true`, les lignes supprimées sont incluses. Fonctionne uniquement pour les entrées que l'on peut restaurer.",
    onlyDeleted:
      "Avec `true`, seules les lignes supprimées sont renvoyées. Fonctionne uniquement pour les entrées que l'on peut restaurer, et pas avec `includeDeleted`.",
    filter: "Un filtre de champ avec `field`, `op` et `value`. `op` est l'un de {ops}.",
    filters:
      "Plusieurs filtres de champ, chacun avec `field`, `op` et `value`. `op` est l'un de {ops}.",
    namedFilter: "Nom d'un filtre fourni par l'application.",
    aggregate:
      "Renvoie des sommes, des moyennes ou des nombres au lieu de lignes. `measures` est une liste de 20 `{ field, kind }` au maximum, où `kind` vaut `sum`, `avg`, `count`, `min` ou `max`. `groupBy` est facultatif et indique le champ de regroupement.",
    fields:
      "Renvoie uniquement ces champs stockés. Les lignes contiennent alors `id`, `version` et les champs indiqués ; les champs calculés sont absents. Un nom inconnu échoue avec `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
