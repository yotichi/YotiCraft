# API del servidor

Índice generado desde el código real que estaba cargado. `api.wrap("módulo", "función", wrapper)`
recibe la función original como primer argumento. Para las clases se listan sus métodos.

## server

YotiCraft - servidor local (editor estilo editor de imágenes).

| Función | Firma | Descripción |
|---|---|---|
| `_active_users` | `()` |  |
| `_addon_started` | `()` |  |
| `_brush_key` | `(name)` |  |
| `_build_bubbles` | `(pid, path, items, keep_ids=(), cfg=None)` | Borra el texto original de cada región detectada y arma las capas de texto de la página. |
| `_clean_brush` | `(b)` | Valida un pincel que viene del editor (solo se aceptan puntas y texturas ya guardadas aquí). |
| `_clean_flags` | `(profiles=False)` |  |
| `_clean_one` | `(img, pid, bid, box, art=False, others=(), poly=None, limit=None)` |  |
| `_colored_watermark` | `(img, box)` | Marca de agua de color en una página en blanco y negro. |
| `_convert_brush_files` | `(got, extra)` | Convierte los archivos y guarda cada original (en data/brushes/sources) para poder reimportarlos. |
| `_deny` | `(request, msg='', code=401)` |  |
| `_drop_colored` | `(items, img)` | Quita las cajas con color en una página que por lo demás es en blanco y negro. |
| `_drop_nontext` | `(items, cfg, W=0, H=0, img=None)` | Quita de la detección lo que Configuración marque como «no es diálogo». |
| `_drop_patches` | `(removed, pages)` | Borra los parches de los textos quitados que ya no usa nadie. |
| `_font_family` | `(stem)` |  |
| `_iou` | `(a, b)` |  |
| `_keep_keys` | `(cfg)` | Un dispositivo remoto ve las API keys tapadas: al guardar o listar modelos se usan las guardadas. |
| `_local_read` | `(path, opts, cfg)` |  |
| `_locks` | `(proj, pid, users=None)` | {globo: cliente} que lo tiene: el primero que lo seleccionó. |
| `_merge_patch` | `(state, patch, locks, me)` | Aplica lo que cambió un navegador: globos nuevos, cambiados y borrados (uno por uno, así no pisa lo que |
| `_note_change` | `(pids, index=False)` | Anota qué páginas cambiaron (o la lista de páginas, «*»), para avisar a los demás. |
| `_ocr_status` | `()` |  |
| `_overlaps` | `(a, b)` | Qué parte de la caja a cae dentro de b. |
| `_profile_companions` | `(items, i, W, H)` | Descripción que acompaña a una ficha: mismo margen, pegada arriba/abajo y en vertical. |
| `_profile_desc_box` | `(item, W, H)` | ¿Esta caja es la descripción de una ficha? (texto de oficio, vertical, estrecha, al margen). |
| `_profile_name_companions` | `(items, i, W, H)` | Insignia del nombre pegada a una descripción de ficha (aunque el OCR la lea mal). |
| `_prune_tips` | `(items)` | Borra puntas/texturas que ya no usa ningún pincel NI ningún trazo pintado en los proyectos |
| `_raster_prune` | `(pid, refs)` | Borra las versiones viejas: deja las que usa el estado y las últimas RASTER_KEEP de cada capa. |
| `_raster_refs` | `(pid, state)` | {nombre de archivo: (capa, versión)} de las capas de píxeles que usa el estado. |
| `_read_json` | `(path, default)` |  |
| `_read_text` | `(path)` |  |
| `_repeated_bubbles` | `(pages)` | Marca los textos que se repiten como marca de agua en 3 páginas o más. |
| `_replace` | `(tmp, path)` |  |
| `_retry` | `(fn, tries=25)` |  |
| `_series_fields` | `(body, item)` |  |
| `_sfx_items` | `(path, opts, cfg, items)` | Modo local: la IA (con imagen) busca solo las onomatopeyas; se descartan las que repiten un globo. |
| `_write_json` | `(path, data)` |  |
| `access_info` | `(request: starlette.requests.Request)` |  |
| `access_key` | `(reset=False)` |  |
| `access_reset` | `(request: starlette.requests.Request)` |  |
| `add_image_bytes` | `(name, data)` |  |
| `brush_tags_op` | `(body: dict = Body(PydanticUndefined))` | Un cambio en las etiquetas (poner/quitar, nueva, renombrar, borrar, qué muestra la paleta). |
| `cfg_for_project` | `()` | Configuración + glosario del proyecto actual (se suma a las instrucciones de la IA). |
| `chatgpt_connect` | `()` | Abre el inicio de sesión en el navegador de este PC (también si se pidió desde la tablet). |
| `chatgpt_disconnect` | `()` |  |
| `chatgpt_status` | `()` |  |
| `clean` | `(pid: str, body: dict = Body(PydanticUndefined))` | body: {"id": bubble_id, "box": [x,y,w,h]} -> nuevo parche. |
| `clean_detected_all` | `(body: dict = Body({}))` | Quita números, créditos y fichas de todas las páginas del capítulo. |
| `clean_detected_page` | `(pid: str, body: dict = Body({}))` | Quita números y créditos de una página ya detectada (y fichas con profiles=true). |
| `create_project` | `(name, series=None, chapter='')` |  |
| `current_project` | `()` |  |
| `default_config` | `()` |  |
| `delete_all` | `()` |  |
| `delete_brush` | `(bid: str, group: bool = False)` | Borra un pincel; con group=true, todos los de su grupo (un bundle entero). |
| `delete_page` | `(pid: str)` |  |
| `delete_project` | `(pid: str)` |  |
| `delete_series` | `(sid: str, chapters: bool = False)` | Borra la serie. Sus capítulos pasan a «Sin serie», o se borran también si chapters=true. |
| `diag_save` | `(request: starlette.requests.Request, data: dict = Body(PydanticUndefined))` | Resultados de la prueba de velocidad de los pinceles (/?diag), para revisarlos desde el PC. |
| `edit_brush` | `(bid: str, body: dict = Body(PydanticUndefined))` |  |
| `edit_project` | `(pid: str, body: dict = Body(PydanticUndefined))` |  |
| `edit_series` | `(sid: str, body: dict = Body(PydanticUndefined))` |  |
| `erase` | `(pid: str, image: fastapi.datastructures.UploadFile = File(PydanticUndefined), mask: fastapi.datastructures.UploadFile = File(PydanticUndefined), x: int = Form(PydanticUndefined), y: int = Form(PydanticUndefined))` | Herramienta "Borrar IA": reconstruye con LaMa la zona pintada por el usuario. |
| `export` | `(files: List[fastapi.datastructures.UploadFile] = File(PydanticUndefined), fmt: str = Form(cbz), name: str = Form(manga_traducido), ext: str = Form(png))` |  |
| `free_port` | `(start=7870)` |  |
| `gate` | `(request, call_next)` |  |
| `get_brush_tags` | `()` |  |
| `get_brushes` | `()` |  |
| `get_config` | `(request: starlette.requests.Request)` |  |
| `get_one_page` | `(pid: str)` |  |
| `get_page` | `(pid)` |  |
| `get_series` | `(sid)` |  |
| `get_sysfont` | `(fid: str)` |  |
| `import_brushes` | `(files: List[fastapi.datastructures.UploadFile] = File(PydanticUndefined))` |  |
| `index` | `()` |  |
| `index_path` | `()` |  |
| `is_local` | `(request)` |  |
| `krita_tags` | `(file: fastapi.datastructures.UploadFile = File(None))` | Las etiquetas de pinceles del Krita de este usuario (solo se leen: se trabaja sobre una copia). |
| `lan_ips` | `()` |  |
| `lan_urls` | `()` |  |
| `list_fonts` | `()` |  |
| `list_pages` | `()` |  |
| `list_projects` | `()` |  |
| `list_series` | `()` |  |
| `list_sysfonts` | `()` | Familias instaladas en el sistema (solo los nombres; cada archivo se pide al usarlo). |
| `load_config` | `()` |  |
| `load_index` | `()` |  |
| `migrate_legacy` | `()` | Versiones anteriores guardaban todo en data/pages.json: se mueve a un primer proyecto. |
| `models` | `(cfg: dict = Body(PydanticUndefined))` |  |
| `natural_key` | `(s)` |  |
| `new_project` | `(body: dict = Body(PydanticUndefined))` |  |
| `new_series` | `(body: dict = Body(PydanticUndefined))` |  |
| `no_cache` | `(request, call_next)` | El navegador siempre pide la versión actual del editor (si no, tras una actualización puede seguir |
| `ocr_install` | `(request: starlette.requests.Request, body: dict = Body(PydanticUndefined))` | Windows: instala el OCR de un idioma (Add-WindowsCapability; pide permiso de administrador en el PC). |
| `ocr_status` | `(request: starlette.requests.Request)` |  |
| `open_project` | `(pid: str)` |  |
| `page_path` | `(p)` |  |
| `pages_dir` | `()` |  |
| `patches_dir` | `()` |  |
| `proj_dir` | `()` |  |
| `proj_url` | `()` |  |
| `project_meta` | `()` |  |
| `projects` | `()` |  |
| `public` | `(p)` |  |
| `raster_dir` | `()` |  |
| `read_region` | `(pid: str, body: dict = Body(PydanticUndefined))` | Herramienta "Leer zona": lee y traduce lo que el usuario encerró (una onomatopeya, un globo que faltó). |
| `reimport_brushes` | `(group: str = Form(PydanticUndefined), files: List[fastapi.datastructures.UploadFile] = File(None))` | Vuelve a convertir los pinceles importados de un grupo con el importador actual. Usa los originales |
| `reorder` | `(ids: List[str] = Body(PydanticUndefined))` |  |
| `save_brush` | `(body: dict = Body(PydanticUndefined))` |  |
| `save_index` | `(pages)` |  |
| `save_patch_image` | `(pid: str, bid: str = Form(PydanticUndefined), x: int = Form(PydanticUndefined), y: int = Form(PydanticUndefined), file: fastapi.datastructures.UploadFile = File(PydanticUndefined))` | El borrado de un texto retocado a mano en el editor («Editar borrado»). Se guarda como archivo nuevo |
| `save_raster` | `(pid: str, layer: str = Form(PydanticUndefined), rev: str = Form(PydanticUndefined), parent: str = Form(), x: int = Form(0), y: int = Form(0), full: str = Form(), file: fastapi.datastructures.UploadFile = File(PydanticUndefined))` | Guarda una versión de una capa de píxeles: entera (full) o un rectángulo que se pega sobre la versión |
| `save_series` | `(items)` |  |
| `save_state` | `(pid: str, body: dict = Body(PydanticUndefined))` |  |
| `save_text_mask` | `(pid: str, bid: str = Form(PydanticUndefined), file: fastapi.datastructures.UploadFile = File(PydanticUndefined))` | La máscara de un texto («Pintar máscara»): lo pintado oculta el texto ahí. Archivo nuevo cada vez (el |
| `set_config` | `(cfg: dict = Body(PydanticUndefined))` |  |
| `set_current` | `(pid)` |  |
| `set_skip` | `(pid: str, body: dict = Body(PydanticUndefined))` | Marca la página para que "Traducir todo" y "Detectar todo" la salten (portadas, créditos, avisos). |
| `sync` | `(body: dict = Body(PydanticUndefined))` | Cada navegador pregunta cada pocos segundos: dice quién es, en qué página y qué texto tiene elegido, y recibe |
| `translate` | `(pid: str, opts: dict = Body(PydanticUndefined))` |  |
| `translate_batch` | `(body: dict = Body(PydanticUndefined))` | Modo local: lee varias páginas en tu PC y traduce todos sus textos en una sola consulta a la IA |
| `translate_text` | `(body: dict = Body(PydanticUndefined))` |  |
| `translate_texts_ep` | `(body: dict = Body(PydanticUndefined))` | Traduce textos ya detectados (y quizá corregidos a mano), de una o varias páginas, sin volver a leer |
| `upload` | `(files: List[fastapi.datastructures.UploadFile] = File(PydanticUndefined))` |  |
| `upload_fonts` | `(files: List[fastapi.datastructures.UploadFile] = File(PydanticUndefined))` |  |
| `who` | `(request, call_next)` | Quién pide (pestaña del navegador) y en qué proyecto trabaja: ver «varios usuarios a la vez». |

| Clase | Métodos |
|---|---|
| `_DownloadJob` | `poll(self)` |

## cleaner

Borrado del texto original de los globos (sin GPU, solo OpenCV).

| Función | Firma | Descripción |
|---|---|---|
| `_bubble_shape` | `(filled, X0, Y0)` | Ancho disponible del globo fila por fila, para que cada línea use el espacio real. |
| `_char_size` | `(box, text)` |  |
| `_clean_bubble` | `(img, x, y, w, h, want_mask=False, others=(), poly=None, limit=None)` | Globo claro con borde: encuentra el globo que toca la caja y borra todo su texto. |
| `_clean_inpaint` | `(img, x, y, w, h, poly=None)` | Texto sobre dibujo: detecta trazos que contrastan y reconstruye el fondo. |
| `_convexity` | `(filled)` |  |
| `_crop_patch` | `(roi_out, mask, X0, Y0)` |  |
| `_find_bubble` | `(gray, thr, bx0, by0, w, h, X0, Y0, X1, Y1, W, H)` | Zona clara que toca la caja. Devuelve (white, comp, filled), None (no es globo) o "leak" (abierta). |
| `_keep_near_box` | `(text, bx, by, w, h, gray=None)` | Qué se borra dentro del globo: las letras, no el dibujo del globo. |
| `_leaked_bubble` | `(filled, layout, box, W, H)` | ¿La zona clara es un globo de verdad o un escape (pelo, tablet, panel)? |
| `_norm_box` | `(box, W, H)` |  |
| `_poly_tilt` | `(pts)` | Inclinación del rectángulo más chico que encierra el contorno: (grados, centro, ancho, alto). |
| `_split_region` | `(filled, X0, Y0, box, others)` | Varios globos pegados forman una sola mancha blanca. Si hay otros textos (que no son parte del mismo |
| `_tight_box` | `(box, W, H, pad=0.12)` | Caja del texto con un margen proporcional, dentro de la página. |
| `bubble_text` | `(img, box, others=())` | Si la caja está dentro de un globo, devuelve (x, y, imagen_bgr_solo_texto, id_del_globo). |
| `clean_art` | `(img, box, poly=None)` | Borra letras dibujadas sobre el dibujo (onomatopeyas): siempre reconstruye el fondo, sin buscar globo. |
| `clean_text` | `(img, box, others=(), poly=None, limit=None)` | Borra el texto dentro de `box` (x, y, w, h en px). |
| `group_items` | `(items)` | Índices de los textos agrupados: [[i, j], [k], …] (juntos = mismo bloque de texto). |
| `poly_crop` | `(img, poly)` | Recorte de lo que está dentro del contorno (lo de afuera se pinta del color del fondo de adentro) y |
| `poly_mask` | `(poly, X0, Y0, shape, grow=0)` | Máscara (en coordenadas de la zona que empieza en X0, Y0) del contorno que dibujó el usuario. |
| `poly_rect` | `(poly)` | Caja sin girar (x, y, w, h) y grados del rectángulo girado que encierra el contorno. |
| `read_image` | `(path)` |  |
| `same_block` | `(a, b, ta='', tb='')` | ¿Son dos pedazos del mismo texto (columnas o líneas vecinas de un mismo globo)? Se juntan si están |
| `write_png` | `(path, img)` |  |

## llm

Motores de IA: detectan los globos, leen el texto y lo traducen en una sola llamada.

| Función | Firma | Descripción |
|---|---|---|
| `_call` | `(eng, e, prompt, image=None, json_mode=True)` | Llama al motor con reintentos y, si sigue saturado, prueba el modelo de respaldo. |
| `_call_once` | `(eng, e, prompt, image=None, json_mode=True)` | image = (b64, mime) o None. Devuelve el texto de la respuesta. |
| `_cfg_with_model` | `(cfg, model)` |  |
| `_chatgpt` | `(e, prompt, image=None, json_mode=True)` | Tu plan de ChatGPT (Plus/Pro) con «Sign in with ChatGPT»: no hay costo por token, cuenta para el límite del plan. |
| `_clean_line` | `(t)` |  |
| `_convert` | `(items, e, scale, orig)` |  |
| `_engine_cfg` | `(cfg)` |  |
| `_find_items` | `(data)` | Acepta variantes: {"bubbles": [...]}, una lista directa u otra clave con una lista. |
| `_history_txt` | `(history)` |  |
| `_ollama_native` | `(e, prompt, image=None, json_mode=True)` | API propia de Ollama: a diferencia de la compatible con OpenAI, permite fijar el tamaño del contexto |
| `_parse_google` | `(data)` |  |
| `_pick` | `(it, *keys)` |  |
| `_raise_http` | `(r)` |  |
| `build_page_prompt` | `(opts, coords, sent_size)` |  |
| `build_sfx_prompt` | `(opts, coords, sent_size, extra='')` |  |
| `build_text_prompt` | `(text, opts)` |  |
| `expressive` | `(tgt)` | Regla para no perder la intención del diálogo: los signos expresivos del original se conservan. |
| `find_sfx` | `(cfg, path, opts, log_path=None)` | Solo las onomatopeyas de la página (para el modo local, donde el detector no las encuentra). |
| `fix_open_marks` | `(t)` | «¡!» o «¿?» vacíos (la IA copió los signos donde iban en japonés): el ¡ / ¿ va al comienzo de la frase. |
| `google_translate` | `(text, src, tgt)` | Google Translate gratuito (sin key). Rápido y sin límite práctico, pero sin contexto. |
| `list_models` | `(cfg)` |  |
| `parse_json` | `(text)` |  |
| `prepare_image` | `(path, max_side=1600)` |  |
| `read_and_translate` | `(cfg, image_b64, opts, history=(), model=None, mime='image/png')` | La IA lee la imagen (sin OCR local) y traduce en la misma llamada. Devuelve (original, traducción). |
| `read_crop` | `(cfg, image_b64, opts, mime='image/png')` | La IA lee un recorte de la página (una onomatopeya o un texto que faltó) y lo traduce. |
| `refine_translations` | `(cfg, origs, drafts, opts, labels=None)` | Segunda pasada: la IA revisa su propia traducción (errores, nombres, naturalidad) antes de entregarla. |
| `translate_blocks` | `(cfg, texts, opts, labels=None)` | Traduce todos los textos de una página (o de varias, con `labels` = página de cada texto) |
| `translate_line` | `(cfg, text, opts, history=(), model=None)` | Traduce una línea de diálogo de juego / novela visual. Devuelve solo la traducción. |
| `translate_page` | `(cfg, path, opts, log_path=None)` |  |
| `translate_text` | `(cfg, text, opts)` |  |

| Clase | Métodos |
|---|---|
| `Busy` |  |
| `LLMError` |  |

## local_reader

Modo local del traductor de manga: detector de texto + OCR en tu PC. La IA (o Google) solo traduce texto.

| Función | Firma | Descripción |
|---|---|---|
| `_confident` | `(img, boxes)` | Los bloques seguros pasan. Los dudosos solo si no pisan a uno seguro, no son dibujo (líneas finas) |
| `_drop_dupes` | `(boxes)` | El detector puede dar dos bloques que se pisan: una caja casi entera dentro de otra ya tomada |
| `_drop_lines` | `(ink)` | Quita trazos finos y largos (líneas del dibujo); las letras quedan. |
| `_glyph_width` | `(ink)` | Ancho típico de una letra: la mediana de las manchas compactas. |
| `_line_art` | `(img, box)` | ¿La caja es dibujo (pelo, rayas) y no texto? En el texto casi no hay trazos largos y finos; en el |
| `_looks_vertical` | `(pil_crop)` | Un bloque ancho puede ser texto vertical de muchas columnas (un globo grande): columnas angostas |
| `_overlap` | `(a, b)` | Fracción del más chico de los dos rectángulos que pisa al otro. |
| `_read_vl` | `(eng, img, src, rtl)` | PaddleOCR-VL: se lee el recorte entero. Si hay bloques uno al lado del otro, se leen además por separado |
| `_real_words` | `(text)` | ¿Parece texto de verdad? Al menos una palabra de 3 letras y casi todo letras (no «ERC :3 •»). |
| `_runs` | `(mask1d, join=2, min_len=3)` | Tramos seguidos con tinta en un perfil 1D: [[inicio, fin], …]. |
| `_single_column` | `(pil_crop)` | ¿El recorte es una sola columna de texto vertical? |
| `_stacked_parts` | `(ink, c)` | Partes de arriba / abajo de un grupo de columnas. Se buscan las columnas (franjas verticales de |
| `_text_ink` | `(pil_crop)` | Máscara de tinta del texto, sin el borde del globo (líneas largas que tocan el borde del recorte). |
| `_vertical_chunks` | `(pil_crop, max_px=240)` | Parte una columna vertical larga en trozos que manga-ocr lea bien. |
| `_vl_words` | `(t)` |  |
| `column_groups` | `(pil_crop)` | Separa un bloque de texto vertical en grupos de columnas de tamaño parecido, de derecha a izquierda. |
| `drop_contained` | `(boxes, frac=0.8)` | Quita las cajas que están casi enteras dentro de otra más grande (el detector a veces repite). |
| `find_panels` | `(img_bgr, size=1000, ink=200, min_area=0.015)` | Las viñetas de la página: el blanco que entra desde el borde (márgenes y espacios entre viñetas, también los |
| `google_batch` | `(texts, src, tgt)` |  |
| `merge_detections` | `(new, old, frac=0.3)` | Los bloques del detector nuevo, más los del anterior que el nuevo no encontró (no pisan a ninguno). |
| `order_panels` | `(P, rtl=True, tol=0.15)` | Viñetas en orden de lectura: filas de arriba a abajo (se corta donde ninguna viñeta cruza) y cada fila de |
| `read_block` | `(pil_crop, src, cfg=None, zone=False)` | Lee un recorte. zone=True: lo pidió «Leer zona» (en Configuración se puede usar PaddleOCR-VL solo ahí). |
| `read_image` | `(path)` |  |
| `read_page` | `(path, opts, cfg, status=<function <lambda> at 0x000001E9BBB70220>, translate=True)` | Devuelve [{box, kind, orig, text}] como llm.translate_page, pero detectando y leyendo en local. |
| `reading_order` | `(boxes, H, rtl=True, img=None)` | Orden de lectura. Con la imagen: viñeta por viñeta (ver find_panels / order_panels) y, dentro de cada una, |
| `reading_rtl` | `(cfg, src)` | Sentido de lectura de la obra (serie o capítulo): manga de derecha a izquierda; cómic, manhwa y webtoon de |
| `split_block` | `(img, box)` | El detector a veces entrega en un solo bloque el texto de varios globos pegados (un globo con varias |
| `tight_crop` | `(pil_crop)` |  |
| `translate_texts` | `(cfg, texts, opts, labels=None)` | Traduce una lista de textos. Con IA: una sola solicitud. Con Google: en lote. |

| Clase | Métodos |
|---|---|
| `BubbleDetector` | `detect(self, img_bgr, conf_thresh=0.4)`; `load(self, status=<function BubbleDetector.<lambda> at 0x000001E9BBB76FC0>)` |
| `TextDetector` | `_prepare_model(self, status)`; `detect(self, img_bgr, conf_thresh=0.4, nms_thresh=0.35)`; `load(self, status=<function TextDetector.<lambda> at 0x000001E9BBB76D40>)` |

## ocr

OCR local del traductor de manga: manga-ocr (japonés) y, para los demás idiomas, el OCR de Windows

| Función | Firma | Descripción |
|---|---|---|
| `_clean_for_ocr` | `(img)` |  |
| `_die_with_parent` | `()` | Linux: llama-server se cierra solo si este programa muere (PR_SET_PDEATHSIG). |
| `_drop_loops` | `(t)` | Los modelos de visión a veces repiten un renglón sin parar: se deja una sola vez. |
| `_fix_homoglyphs` | `(line, script)` | «HAM НАДО» -> «НАМ НАДО»: si la línea es casi toda cirílica/griega, las palabras hechas solo de |
| `_http_why` | `(err)` | Motivo corto de un error de red (sin la URL entera). |
| `_is_light_text` | `(arr)` | True si el texto es claro sobre fondo oscuro (lo típico de los cuadros de diálogo). |
| `_run_async` | `(op)` |  |
| `_runs` | `(mask)` | Tramos seguidos de True: [(desde, hasta), …]. |
| `_word_spans` | `(rgb)` | Columnas de cada palabra de una línea (texto oscuro sobre claro): se corta donde hay un hueco |
| `clean_for_ocr` | `(img, info=False)` | Deja en el recorte solo lo que parece letra: quita las rayas finas y largas (líneas de velocidad o de |
| `clean_ocr` | `(t)` | Arreglos típicos de manga-ocr: puntos sueltos -> puntos suspensivos. |
| `prep_for_ocr` | `(img, invert='auto')` | manga-ocr espera texto oscuro sobre fondo claro: invierte si hace falta y agranda texto chico. |
| `segment_lines` | `(img, invert='auto')` | Separa un cuadro de texto horizontal en líneas (manga-ocr lee bien una línea, mal un bloque). |
| `side_blocks` | `(img, rtl=False)` | Bloques de texto puestos uno al lado del otro dentro de un globo (p. ej. «IT'S NOA ♡» a la izquierda y |
| `text_engine` | `()` | El lector de texto de este sistema para los idiomas que no son japonés. |
| `text_reader` | `(src, pref='auto', zone=False)` | El lector para un idioma que no es japonés, según Configuración: |

| Clase | Métodos |
|---|---|
| `MangaOcrEngine` | `load(self)`; `read(self, img, invert='auto')`; `read_block(self, img, invert='auto')` |
| `PaddleVlEngine` | `_llama_asset(assets)`; `has_model()`; `read(self, img, src='en', invert='auto', with_score=False)`; `server_path()` |
| `RapidOcrEngine` | `_catalog()`; `_engine(self, src)`; `_rec(eng, arr, with_score=False)`; `available()`; `files_for(src)`; `read(self, img, src='ko', invert='auto', with_score=False)` |
| `WindowsOcrEngine` | `_api()`; `_engine(self, src)`; `pick_tag(tags, src)`; `read(self, img, src='ja', invert='auto')` |

## lama

Borrado con IA: LaMa (big-lama en ONNX) reconstruye el dibujo debajo del texto.

| Función | Firma | Descripción |
|---|---|---|
| `_run` | `(crop_bgr, crop_mask)` | crop_bgr y crop_mask del mismo tamaño -> imagen reconstruida (mismo tamaño). |
| `available` | `()` |  |
| `inpaint` | `(img, mask, status=<function <lambda> at 0x000001E9BB333D80>)` | Reconstruye las zonas marcadas en `mask` (uint8, mismo tamaño que img). Devuelve una copia de img. |
| `load` | `(status=<function <lambda> at 0x000001E9BAEE6E80>)` |  |

## brushes

Pinceles: importa pinceles de Krita (.kpp, .bundle), GIMP (.gbr, .gih), Photoshop (.abr) e imágenes

| Función | Firma | Descripción |
|---|---|---|
| `_abr_image` | `(data, pos, compression, top, left, bottom, right, depth)` |  |
| `_alpha_tip` | `(mask)` | Máscara en escala de grises donde el valor es la opacidad (gbr, abr). |
| `_curve` | `(txt)` | '0,0;0.5,0.8;1,1;' -> [[0,0],[0.5,0.8],[1,1]] |
| `_curve_k` | `(txt)` | '0,0;0.5,0.8,is_corner;1,1;' -> [[0,0],[0.5,0.8,1],[1,1]] (con la marca de esquina de Krita). |
| `_decode_maybe_twice` | `(b64)` |  |
| `_f` | `(v, d=0.0)` |  |
| `_fit` | `(im)` |  |
| `_inv_norm` | `(q)` |  |
| `_is_gray` | `(im)` |  |
| `_k_dyn` | `(ps, notes)` | Todas las opciones con curva que el motor sabe usar. |
| `_k_extras` | `(ps, notes)` | Modo de pintura, aerógrafo, nitidez, origen del color. |
| `_k_smudge` | `(ps, notes)` | Mezcla de color de Krita (KisColorSmudgeOp): largo de la mezcla, cuánto color pone y radio de la mezcla. |
| `_k_tip` | `(ps, res, notes)` | Punta, tamaño, espaciado y ángulo de «brush_definition» (del pincel o del de máscara). |
| `_kopt` | `(ps, opt, rng=(0.0, 1.0), checkable=True, notes=None)` | Una opción con curva de Krita (Tamaño, Opacidad…): None si está apagada. |
| `_manifest_tags` | `(z)` | Etiquetas que trae un .bundle de Krita para cada pincel (META-INF/manifest.xml). |
| `_myb_curve` | `(pts, x)` |  |
| `_nice` | `(name)` | 'a)_Eraser_Circle' -> 'a) Eraser Circle' (como lo muestra Krita) |
| `_noise` | `(n, seed, octaves=5, base=4, persist=0.55)` | Ruido fractal 0-1 (n×n, se repite en los bordes) para generar puntas y granos. |
| `_other_resource` | `(name)` |  |
| `_pc_curve` | `(pts, strength)` | Curva de Procreate («{x, y}») con su fuerza: a fuerza s, el valor va de (1 - s) a 1 (como el deslizador). |
| `_pc_generated` | `(kind, name)` | Las puntas y granos «de serie» de Procreate vienen dentro de la app, no en el archivo. Se genera uno |
| `_pc_settings` | `(raw)` |  |
| `_rle_rows` | `(data, pos, height, width)` |  |
| `_sensors` | `(txt, use_curve=True, common=None)` | Lee los sensores de una opción (presión, velocidad, dirección, azar…). Una opción puede tener varios |
| `_sensors_k` | `(txt)` | Sensores de una opción tal como los lee Krita 5 (KisKritaSensorPack::read). Devuelve (lista, curva común). |
| `_store_png` | `(im)` | Guarda una imagen en tips/ (sin repetir: el nombre es el md5) y devuelve su URL. |
| `_tag_name` | `(t)` |  |
| `_tip_from_file` | `(fname, raw, notes, mode, scale, mid=None)` |  |
| `_tip_preset` | `(name, group, source, tip, spacing=0.1)` |  |
| `brush_tags` | `(d, b)` | Etiquetas de un pincel: las puestas a mano, o las que trajo su paquete. |
| `import_file` | `(filename, data, extra=None)` | Devuelve (pinceles nuevos, avisos). extra: {nombre de archivo: bytes} subidos junto con este |
| `init` | `(data_dir)` |  |
| `krita_tag_db` | `()` | El resourcecache.sqlite de Krita 5 de este usuario (o None). |
| `light_tip` | `(im)` | Punta de «conservar luminosidad»: se guarda en grises (con su transparencia); el editor le pone el |
| `load` | `()` |  |
| `load_tags` | `()` |  |
| `mask_tip` | `(im)` | Punta usada como máscara: lo oscuro y opaco pinta. Se guarda como negro con transparencia. |
| `read_abr` | `(data)` | Devuelve la lista de puntas (imágenes en escala de grises: el valor es la opacidad). |
| `read_gbr` | `(data, pos=0)` | Devuelve (imagen, es_mascara, nombre, espaciado 0-1, posición siguiente). |
| `read_gih` | `(data)` | Pincel animado de GIMP: varias puntas. Devuelve (imágenes, nombre, espaciado, selección). |
| `read_kpp` | `(data, resources, group, notes_extra=())` | resources: {nombre de archivo (en minúsculas): bytes} con las puntas y texturas del bundle. |
| `read_krita_tags` | `(path)` | Lee (sin tocar el original: se copia) las etiquetas de pinceles de la base de recursos de Krita 5. |
| `read_myb` | `(data, name, prev=None)` | Pincel de MyPaint -> pincel propio. prev: bytes de <nombre>_prev.png (el ícono que trae Krita). |
| `read_procreate` | `(files, prefix, group)` | files: {ruta dentro del zip: bytes}; prefix: carpeta del pincel ('' en un .brush suelto). |
| `read_source` | `(name)` |  |
| `read_svg` | `(data)` | Como Krita (KisSvgBrush): dibuja el SVG con Qt a 1000 px de ancho sobre blanco y lo pasa a grises. |
| `resources_in_use` | `(items)` |  |
| `save` | `(items)` |  |
| `save_source` | `(fname, data)` |  |
| `save_tags` | `(d)` |  |
| `tags_op` | `(d, op, items)` | Aplica un cambio a las etiquetas. items: los pinceles importados (para las etiquetas de su paquete). |
| `tip_from_images` | `(images, mode=None, select='constant', mid=None)` | images: lista de (imagen PIL, es_mascara_de_opacidad). Devuelve la parte "tip" del pincel. |

| Clase | Métodos |
|---|---|
| `_Res` | `get(self, key, default=None)` |

## addons

Sistema de complementos (plugins) de YotiCraft.

| Función | Firma | Descripción |
|---|---|---|
| `_add_event` | `(app, name: 'str', fn: 'Callable')` | Compatible con FastAPI viejo (add_event_handler) y nuevo (router.on_startup). |
| `_read_json` | `(path: 'Path', default)` |  |
| `_write_json` | `(path: 'Path', data)` |  |

| Clase | Métodos |
|---|---|
| `AddonAPI` | `add_shutdown(self, fn: 'Callable')`; `add_startup(self, fn: 'Callable')`; `asset(self, rel: 'str') -> 'str'`; `config(self, defaults: 'dict | None' = None) -> 'dict'`; `config_path(self) -> 'Path'`; `delete(self, path: 'str', **kwargs)`; `emit(self, name: 'str', *args, **kwargs)`; `get(self, path: 'str', **kwargs)`; `hook(self, name: 'str', fn: 'Callable', priority: 'int' = 100)`; `log(self, *args)`; `module(self, name)`; `override(self, module, attr: 'str', value)`; `patch_source(self, relpath: 'str', find: 'str', replace: 'str', count: 'int' = 1)`; `post(self, path: 'str', **kwargs)`; `put(self, path: 'str', **kwargs)`; `restore(self)`; `route(self, path: 'str', handler: 'Callable | None' = None, methods=('GET',), **kwargs)`; `save_config(self, data: 'dict')`; `wrap(self, module, attr: 'str', wrapper: 'Callable', name: 'str | None' = None)` |
| `AddonManager` | `_enabled_state(self) -> 'dict'`; `_is_enabled(self, aid: 'str') -> 'bool'`; `_load_one(self, meta: 'dict', info: 'dict')`; `_register_admin(self)`; `_save_enabled(self, aid: 'str', enabled: 'bool')`; `discover(self) -> 'dict[str, dict]'`; `emit(self, name: 'str', *args, **kwargs)`; `hook(self, name: 'str', fn: 'Callable', priority: 'int' = 100)`; `load(self)`; `on_shutdown(self, fn: 'Callable')`; `on_startup(self, fn: 'Callable')` |

## sysfonts

Fuentes instaladas en el computador: se buscan en las carpetas de fuentes del sistema y se leen sus nombres

| Función | Firma | Descripción |
|---|---|---|
| `_extract` | `(data, off)` | Arma una fuente sola con las tablas de una cara de la colección. |
| `_face_info` | `(data, off)` |  |
| `_names` | `(data, start, length)` | Nombres de la tabla «name»: {id: texto}, prefiriendo los de Windows en inglés. |
| `_read_head` | `(path, size=None)` |  |
| `_scan_data` | `(data)` |  |
| `_scan_file` | `(path)` | Caras de un archivo: [(índice en la colección o -1, info)]. |
| `_tables` | `(data, off)` | Tabla de contenidos de una fuente (sfnt) que empieza en `off`: {etiqueta: (inicio, largo)}. |
| `_u16` | `(b, o)` |  |
| `_u32` | `(b, o)` |  |
| `face_bytes` | `(fid)` | El archivo de una cara, listo para el navegador (una cara sacada de una colección es una fuente aparte). |
| `font_dirs` | `()` |  |
| `scan` | `(force=False)` | Lista de familias [{family, faces: [{id, weight, italic}]}], recalculada solo si cambian las carpetas. |

## chatgpt_auth

Usar tu plan de ChatGPT (Plus o Pro) para traducir, con el inicio de sesión oficial «Sign in with ChatGPT»

| Función | Firma | Descripción |
|---|---|---|
| `_abrir` | `(req, timeout)` |  |
| `_b64d` | `(s)` |  |
| `_b64e` | `(b)` |  |
| `_completar` | `(q)` |  |
| `_contexto_ssl` | `()` |  |
| `_escribir` | `(ruta: pathlib._local.Path, datos)` |  |
| `_host_id` | `()` |  |
| `_http_json` | `(url, form=None, cabeceras=None, timeout=30)` |  |
| `_leer` | `(ruta: pathlib._local.Path)` |  |
| `_oidc` | `()` |  |
| `_validar_id_token` | `(tok, client_id, nonce)` |  |
| `_verificar_rs256` | `(mensaje, firma, jwk)` |  |
| `conectar` | `(abrir_navegador=True) -> str` | Abre el navegador del PC para iniciar sesión. Devuelve la URL (por si no se abre sola). |
| `desconectar` | `() -> bool` |  |
| `estado` | `() -> dict` |  |
| `modelos` | `() -> list` |  |
| `responder` | `(modelo: str, prompt: str, image=None, json_mode=True, timeout=None) -> str` | Una respuesta de texto (o JSON) del modelo. image = (b64, mime) o None. |
| `token` | `() -> str` |  |

| Clase | Métodos |
|---|---|
| `_Callback` | `address_string(self)`; `date_time_string(self, timestamp=None)`; `do_GET(self)`; `end_headers(self)`; `finish(self)`; `flush_headers(self)`; `handle(self)`; `handle_expect_100(self)`; `handle_one_request(self)`; `log_date_time_string(self)`; `log_error(self, format, *args)`; `log_message(self, *a)`; `log_request(self, code='-', size='-')`; `parse_request(self)`; `send_error(self, code, message=None, explain=None)`; `send_header(self, keyword, value)`; `send_response(self, code, message=None)`; `send_response_only(self, code, message=None)`; `setup(self)`; `version_string(self)` |
| `ErrorChatGPT` |  |
| `LimiteDeUso` |  |
| `Saturado` |  |
