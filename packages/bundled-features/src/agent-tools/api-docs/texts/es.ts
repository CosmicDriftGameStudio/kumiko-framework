import type { ApiDocsTexts } from "./types.ts";

export const esApiDocsTexts = {
  text: {
    "overview.title": "Primeros pasos",
    "overview.description": "Lo que necesitas y tus primeras llamadas a la API HTTP.",
    "overview.intro":
      "Cada llamada es un POST con cuerpo JSON. `type` nombra la llamada y `payload` contiene sus campos.",
    "overview.endpoints.heading": "Direcciones",
    "overview.endpoints.query": "Lee datos. Nunca cambia nada.",
    "overview.endpoints.write": "Cambia datos: crear, actualizar, eliminar o una acción concreta.",
    "overview.endpoints.batch": "Ejecuta varias llamadas de escritura juntas: o todas o ninguna.",
    "overview.endpoints.queryBatch":
      "Ejecuta varias lecturas en una sola solicitud. Cada una se comprueba por separado y un fallo no afecta a las demás.",
    "overview.auth.heading": "Cuenta",
    "overview.auth.body":
      "Envía un token de API en la cabecera `Authorization` como `Bearer <token>`. Las peticiones con token no necesitan cookie ni token CSRF. El token también fija la cuenta en la que se ejecuta la petición, así que nunca envías un ID de cuenta o de tenant.\n\nUn frontend de navegador inicia sesión en su lugar: `POST /api/auth/login` con `email` y `password` establece la cookie de sesión `kumiko_auth` (HttpOnly) y la cookie `kumiko_csrf`, que los scripts pueden leer. Si el usuario tiene un segundo factor, la respuesta es `{ mfaRequired: true, challengeToken }` y no establece cookies; envía `{ challengeToken, code }` a `POST /api/auth/mfa/verify`, que entonces establece ambas cookies. `{ mfaSetupRequired: true, preauthSetupToken }` significa que el usuario debe configurar primero un segundo factor; empieza con `POST /api/auth/mfa/preauth-enable-start` y envía `preauthSetupToken` y `accountLabel` (el correo introducido). Qué métodos de inicio de sesión existen depende de la configuración de la aplicación. El navegador envía la cookie de sesión en cada llamada. Copia el valor de `kumiko_csrf` en la cabecera `X-CSRF-Token` en cada escritura; si falta o no coincide, la respuesta es 403 `csrf_token_mismatch`. Con cookies seguras (`auth.secureCookies`, activadas por defecto con `NODE_ENV=production`) y sin `cookieDomain`, ambos nombres de cookie llevan el prefijo `__Host-`. Lee la cookie CSRF primero como `__Host-kumiko_csrf` y recurre a `kumiko_csrf` si no existe. El servidor también rechaza con 403 `origin_not_allowed` las peticiones con cookie que modifican datos y proceden de un `Origin` ajeno. Se permiten las entradas de `auth.allowedOrigins` (comparación exacta, sin comodines) o, si no está definido, el origen público de la aplicación y el host propio de la API. Si no se conoce ningún origen público o está definido `auth.unsafeSkipOriginCheck: true`, no hay comprobación de origen y solo el token CSRF protege las escrituras. El servidor no envía cabeceras CORS: un frontend en otro origen no puede llamar a la API directamente desde el navegador. Sírvelo desde el mismo origen, por ejemplo detrás de un reverse proxy, o llama a la API con un token desde tu propio servidor.",
    "overview.body.heading": "Cuerpo de la petición",
    "overview.body.body":
      "`type` es el nombre de la llamada, por ejemplo `{exampleType}`. `payload` contiene sus campos. `requestId` es opcional, ver más abajo. El payload puede anidarse como máximo {maxDepth} niveles.",
    "overview.responses.heading": "Respuestas",
    "overview.responses.success":
      "Una lectura correcta devuelve `data`. Una escritura correcta devuelve `isSuccess: true` y `data`.",
    "overview.responses.error":
      "Si falla, el estado HTTP es 4xx o 5xx y el cuerpo contiene `error`. Las llamadas de escritura devuelven además `isSuccess: false`. Decide según `error.code` y el estado. `message` está pensado para personas y puede cambiar.",
    "overview.errors.heading": "Códigos de error",
    "overview.errors.columns": "Código | Estado HTTP | Significado",
    "overview.versions.heading": "Versiones y conflictos",
    "overview.versions.body":
      "Cada registro tiene una `version`. Las llamadas con el campo `version` usan la que leíste por última vez. Las llamadas sin ese campo no la necesitan. Si alguien cambió el registro entretanto, la llamada falla con 409 `version_conflict`. Vuelve a leer el registro, revisa el cambio y envíalo con la nueva versión.",
    "overview.lists.heading": "Listas",
    "overview.lists.intro":
      "Las llamadas que terminan en `:list` devuelven listas y aceptan estos campos:",
    "overview.lists.columns": "Campo | Tipo | Descripción",
    "overview.lists.response":
      "La respuesta contiene `rows` y `nextCursor`. Para la página siguiente envía `nextCursor` como `cursor`. En la última página `nextCursor` es `null`.",
    "overview.batch.heading": "Lotes",
    "overview.batch.body":
      "`POST /api/batch` recibe `commands`, una lista de llamadas de escritura `{ type, payload }`. Se ejecutan en una transacción: si una falla, ninguna surte efecto. La respuesta tiene entonces `isSuccess: false`, el `error` y `failedIndex`, la posición de la llamada fallida contada desde 0. `POST /api/query-batch` recibe `queries`, una lista de 1 a 50 llamadas de lectura `{ type, payload }`. La respuesta contiene `results` en el mismo orden, cada uno con `data` o `error`.",
    "overview.retry.heading": "Reintentos seguros",
    "overview.retry.body":
      "Envía un `requestId` en las llamadas de escritura y de lote, cualquier cadena única por cambio. Si se corta la conexión, vuelve a enviar la misma llamada con el mismo `requestId` en {minutes} minutos: recibes el primer resultado y el cambio no se ejecuta dos veces.",
    "tokens.title": "Token, errores y listas",
    "tokens.description":
      "Crea un token para {appName}, elige sus permisos y consulta errores y listas.",
    "tokens.intro":
      "Un token de API permite que un script u otro servicio llame a la API de {appName} en tu nombre. Sus permisos deciden qué datos puede leer o cambiar.",
    "tokens.create.heading": "Crear un token",
    "tokens.create.step1": "Abre {menuPath}.",
    "tokens.create.step2": "Elige **{createLabel}**.",
    "tokens.create.step3":
      "Introduce un nombre e indica cuántos días es válido el token. Después elige un nivel en la fila de cada área: Sin acceso, Leer o Leer y cambiar. Solo se ofrecen los niveles que tu rol permite. Crea el token. Si la página lo pide, confirma que eres tú.",
    "tokens.create.step4": "Copia el token. Empieza por `kpat_` y se muestra una sola vez.",
    "tokens.expiry":
      "Un token caduca a los {defaultDays} días si no eliges otra caducidad, como máximo {maxDays} días. Si la aplicación envía avisos, recibes uno {reminderDays} días antes de que caduque.",
    "tokens.use.heading": "Usar el token",
    "tokens.use.body":
      "Envía el token en la cabecera `Authorization`. Las peticiones con token no necesitan cookie ni token CSRF.",
    "tokens.scopes.heading": "Permisos",
    "tokens.scopes.intro":
      "Sin elección, el token no tiene acceso a un área. Si no, hay dos niveles, «Leer» y «Leer y cambiar». El segundo permite también todo lo que permite el primero. El nombre en letra de código es el que muestra la lista de tokens.",
    "tokens.scopes.columns": "Área | Nivel | Llamadas",
    "tokens.rateLimit.heading": "Límite de peticiones",
    "tokens.rateLimit":
      "Esta aplicación permite {max} llamadas por token cada {windowSeconds} segundos; el valor predeterminado es {defaultMax} cada {defaultWindowSeconds}. Por encima, la API responde 429 `pat_rate_limited`.",
    "tokens.revoke.heading": "Revocar un token",
    "tokens.revoke.body":
      "Revoca un token en {menuPath} en cuanto dejes de usarlo. Un token actúa siempre con tus roles actuales.",
    "tokens.security.heading": "Seguridad",
    "tokens.security.item1":
      "Trata un token como una contraseña. Guárdalo en un almacén de secretos, nunca en el código, en un repositorio, en una app o página web ni en un log.",
    "tokens.security.item2": "Da a cada script su propio token solo con los permisos que necesita.",
    "tokens.security.item3":
      "Revoca los tokens que ya no uses. Revoca un token de inmediato si puede haberse filtrado.",
    "reference.description":
      "{scopeLabel}: cada llamada con sus campos, un ejemplo y los posibles errores.",
    "reference.right": "Permiso",
    "reference.endpoint": "Dirección",
    "reference.fields.columns": "Campo | Tipo | Obligatorio | Descripción",
    "reference.yes": "sí",
    "reference.no": "no",
    "reference.answers.heading": "Campos de las respuestas",
    "reference.answers.body":
      "Una llamada de escritura responde con `isSuccess: true`, una de lectura no: ahí comprueba el estado HTTP. Estos campos aparecen en muchas respuestas:\n\n- `version`: cuenta los cambios de un registro. La envías en las llamadas que la piden.\n- `insertedAt`, `modifiedAt`: cuándo se creó y se cambió por última vez el registro.\n- `insertedById`, `modifiedById`: qué usuario lo hizo.\n- `changes`, `previous`: qué cambió esta llamada y cómo era antes el registro.\n- `data.kind` con `save` o `delete`, `isNew`, `entityName`, `claimedFileRefIds` en la respuesta de una llamada de escritura: internos, puedes ignorarlos.",
    "reference.noFields": "Esta llamada no recibe campos.",
    "reference.exampleRequest": "Petición de ejemplo",
    "reference.exampleResponse": "Respuesta de ejemplo",
    "reference.status": "Estado: {status}",
    "events.title": "Eventos de webhook",
    "events.description": "Eventos de webhook: cuándo se envían y qué contiene su carga.",
    "events.intro":
      "Un evento de webhook avisa a tu sistema de que algo ha cambiado. Cada evento tiene un nombre, una versión y una carga.",
    "events.delivery.heading": "Entrega",
    "events.versions.heading": "Versiones",
    "events.versions.body":
      "Cada evento tiene su propio número de versión. Solo sube cuando un campo se elimina, cambia de nombre o cambia de tipo. Si se añade un campo, no cambia. Por eso, ignora los campos que no conozcas.",
    "events.list.heading": "Eventos",
    "events.version": "Versión del evento",
    "events.fields.columns": "Campo | Tipo | Siempre presente | Descripción",
    "events.list.intro":
      "Cada evento aparece con sus campos y un ejemplo. Ambos muestran solo la carga, sin los datos de la entrega.",
    "events.example": "Ejemplo de `data`",
    "events.noFields": "Este evento no contiene campos.",
    "events.entity.created": "Se creó un registro de tipo {entity}.",
    "events.entity.updated": "Se actualizó un registro de tipo {entity}.",
    "events.entity.deleted": "Se eliminó un registro de tipo {entity}.",
    "overview.need.heading": "Lo que necesitas",
    "overview.firstCall.heading": "Tu primera llamada",
    "overview.failures.heading": "Si una llamada falla",
    "overview.endpoints.columns": "Dirección | Qué hace",
    "level.read": "Leer",
    "level.write": "Leer y cambiar",
    "reference.tasks.columns": "Qué quieres hacer | Nombre en `type`",
    "reference.errors": "Posibles errores",
    "reference.moreErrors": "Además, los errores de cualquier llamada",
    "reference.everyCall.heading": "Errores de cualquier llamada",
    "events.overview.columns": "Evento | Cuándo se envía | ID en `data`",
    "address.note":
      "Sustituye en los ejemplos {baseUrl} por la dirección de tu instalación y `$API_TOKEN` por tu token.",
    "overview.token":
      "Crea un token en {menuPath} con **{createLabel}**. Los pasos y los permisos se explican en {tokensTitle}.",
    "overview.rights": "Tu token necesita estos permisos: {rights}.",
    "overview.failures.body":
      "Una llamada fallida responde con un estado 4xx o 5xx. Con un 5xx el fallo es nuestro. `error.code` indica el motivo, por ejemplo:",
    "overview.noResponse":
      "¿Ninguna respuesta? Envía otra vez la misma llamada de escritura con el mismo `requestId` en {minutes} minutos, así no ocurre nada dos veces.",
    "overview.allErrors": "Todos los códigos de error están en {tokensTitle}.",
    "tokens.create.warning":
      "El token deja de funcionar si cambias tu contraseña o abandonas la cuenta. Para un programa que se ejecuta de forma permanente, créalo con un usuario propio.",
    "reference.requestId":
      "`requestId` es opcional pero recomendable: usa uno nuevo en cada llamada. Si no llega respuesta, envía la misma llamada con el mismo `requestId` en {minutes} minutos: recibes el primer resultado y nada ocurre dos veces.",
    "reference.requestIdSecret":
      "La respuesta de esta llamada contiene algo que solo se muestra una vez. Por eso aquí solo recibes de nuevo el primer resultado durante {seconds} segundos.",
    "reference.listCall":
      "Esta llamada devuelve una lista y acepta los campos comunes de las listas, ver {tokensTitle}.",
  },
  errorMeanings: {
    validation_error:
      "El payload no coincide con los campos de la llamada. `details` nombra los campos. `unknown_field` solo aparece cuando la lista `fields` de una consulta de lista nombra un campo que no puede devolver. En los demás casos, una clave desconocida en `payload` se ignora sin error, también al escribir: revisa cómo está escrita.",
    unauthenticated: "No se enviaron credenciales válidas.",
    missing_token: "Falta la cabecera `Authorization`.",
    invalid_token: "El token es desconocido, está revocado o ha caducado.",
    ambiguous_auth: "La petición llevaba cookie de sesión y token. Envía solo uno de los dos.",
    access_denied:
      "Al token le falta el permiso para esta llamada, o la llamada solo existe en la app. El permiso necesario figura en la línea «Permiso» de cada llamada.",
    feature_disabled: "Esta función está desactivada o no forma parte de tu plan.",
    not_found: "El registro no existe o no puedes verlo.",
    conflict: "El cambio entra en conflicto con el estado actual de los datos.",
    version_conflict:
      "El registro cambió después de leerlo. Léelo de nuevo y reintenta con la nueva `version`.",
    precondition_failed:
      "Un campo del registro ya no tiene el valor que esperaba el cambio. Vuelve a leer el registro y reintenta.",
    record_locked: "Otro cambio bloquea el registro. Reintenta en un momento.",
    idempotent_replay:
      "Una llamada anterior ya guardó este cambio y nada se escribió dos veces. Trátalo como un éxito. Es poco frecuente: si repites una llamada con el mismo `requestId`, normalmente recibes la primera respuesta.",
    unique_violation: "Ya existe un registro con este valor.",
    unprocessable:
      "Los datos son válidos, pero una regla de negocio rechaza el cambio. `details.reason` nombra la regla.",
    unconfigured:
      "Un ajuste que necesita esta función sigue vacío. Configúralo primero en la app y reintenta.",
    internal_error:
      "Error inesperado del servidor. Tras una llamada de escritura, comprueba primero si el cambio llegó. Si no, reintenta más tarde.",
    member_read_timeout:
      "Una lectura en el servidor tardó demasiado y se detuvo. Reintenta más tarde.",
    rate_limited:
      "Demasiadas peticiones. Espera los segundos que indica la cabecera `Retry-After`.",
    rate_limit_unavailable:
      "El límite de frecuencia no está disponible temporalmente: la llamada se rechazó y no cambió nada. Reintenta en un momento.",
    pat_rate_limited:
      "Demasiadas llamadas con este token. Espera los segundos que indica la cabecera `Retry-After`.",
  },
  listParameters: {
    changedSince:
      "Devuelve solo las filas creadas o modificadas en este instante ISO 8601 o después.",
    cursor: "Posición de `nextCursor` de la página anterior.",
    limit: "Filas por página, {default} por defecto, como máximo {max}.",
    search: "Búsqueda de texto completo en los campos con búsqueda.",
    sort: "Campo por el que ordenar.",
    sortDirection: "`asc` o `desc`.",
    offset: "Número de filas que se omiten. Para paginar es mejor `cursor`.",
    totalCount: "Con `true` recibes además `total`, el número de filas que coinciden.",
    includeDeleted:
      "Con `true` se incluyen las filas eliminadas. Solo funciona con registros que se pueden restaurar.",
    onlyDeleted:
      "Con `true` solo se devuelven las filas eliminadas. Solo funciona con registros que se pueden restaurar, y no junto con `includeDeleted`.",
    filter: "Un filtro de campo con `field`, `op` y `value`. `op` es uno de {ops}.",
    filters: "Varios filtros de campo, cada uno con `field`, `op` y `value`. `op` es uno de {ops}.",
    namedFilter: "Nombre de un filtro que trae la aplicación.",
    aggregate:
      "Devuelve sumas, medias o recuentos en lugar de filas. `measures` es una lista de hasta 20 `{ field, kind }`, donde `kind` es `sum`, `avg`, `count`, `min` o `max`. `groupBy` es opcional e indica el campo por el que se agrupa.",
    fields:
      "Devuelve solo estos campos almacenados. Las filas contienen entonces `id`, `version` y los campos indicados; faltan los campos calculados. Un nombre desconocido falla con `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
