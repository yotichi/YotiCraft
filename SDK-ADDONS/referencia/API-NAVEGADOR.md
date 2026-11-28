# API del navegador

Funciones de nivel superior detectadas en los archivos del editor. Las declaradas con `function`
suelen ser globales (`window.nombre`) y se pueden envolver con `Craft.wrap`. Las `const`
pueden ser léxicas: si no están en `window`, no se envuelven; usá `Craft` o `api.patch_source`.

## app.js (377)

| Nombre | Tipo | Línea |
|---|---|---|
| `$` | const/function | 4 |
| `uid` | const/function | 5 |
| `clamp` | const/function | 6 |
| `esc` | const/function | 7 |
| `savePrefs` | const/function | 12 |
| `krKeys` | const/function | 19 |
| `toolKey` | const/function | 20 |
| `toast` | function | 34 |
| `status` | function | 43 |
| `meUser` | function | 55 |
| `syncHeaders` | function | 61 |
| `api` | function | 64 |
| `downloadBlob` | function | 80 |
| `canvasBlob` | const/function | 86 |
| `svg` | const/function | 89 |
| `toolById` | const/function | 128 |
| `buildToolbox` | function | 130 |
| `syncSwatches` | function | 153 |
| `setColor` | function | 158 |
| `swapColors` | function | 159 |
| `setTool` | function | 162 |
| `toggleBrushMore` | function | 175 |
| `round2` | const/function | 249 |
| `pressureCurveEditor` | function | 251 |
| `speedStart` | function | 298 |
| `speedNext` | function | 299 |
| `penPressure` | function | 317 |
| `penExtra` | function | 323 |
| `curBrush` | function | 332 |
| `useBrush` | function | 339 |
| `brushGroups` | function | 365 |
| `fillBrushSelect` | function | 372 |
| `openBrushes` | function | 387 |
| `showBrushGroup` | function | 398 |
| `buildBrushList` | function | 400 |
| `buildBrushEdit` | function | 485 |
| `applyBrEdit` | function | 609 |
| `deleteBrush` | function | 616 |
| `reimportGroup` | function | 629 |
| `importBrushFiles` | function | 659 |
| `loadBrushes` | function | 692 |
| `buildToolOptions` | function | 701 |
| `fontOptions` | function | 813 |
| `wantFont` | function | 829 |
| `fontsForPage` | function | 849 |
| `loadFonts` | function | 854 |
| `curPage` | const/function | 886 |
| `selBubble` | const/function | 887 |
| `activePaint` | function | 888 |
| `stateForSave` | function | 894 |
| `persist` | function | 905 |
| `hist` | function | 925 |
| `commit` | function | 931 |
| `goHistory` | function | 947 |
| `undo` | const/function | 965 |
| `redo` | const/function | 966 |
| `vRad` | const/function | 987 |
| `mf` | const/function | 988 |
| `viewMat` | function | 990 |
| `imgToScr` | function | 994 |
| `scrToImg` | function | 998 |
| `placeView` | function | 1003 |
| `mirrorView` | function | 1007 |
| `snapRot` | function | 1018 |
| `normRot` | const/function | 1029 |
| `rotateView` | function | 1030 |
| `viewOsd` | function | 1041 |
| `osdMsg` | function | 1050 |
| `sizeOsd` | const/function | 1058 |
| `syncSizeCtl` | function | 1059 |
| `syncAlphaCtl` | function | 1062 |
| `paintView` | function | 1077 |
| `paintViewRect` | function | 1114 |
| `applyView` | function | 1157 |
| `fitView` | function | 1164 |
| `zoomAt` | function | 1174 |
| `nextZoom` | const/function | 1183 |
| `zoomStep` | const/function | 1184 |
| `toImg` | function | 1186 |
| `render2` | function | 1197 |
| `render2Live` | function | 1198 |
| `renderFrame` | function | 1199 |
| `drawUI` | function | 1223 |
| `rotPt` | function | 1228 |
| `corners` | function | 1232 |
| `paintUI` | function | 1236 |
| `cursorTwo` | function | 1416 |
| `cursorAt` | function | 1421 |
| `drawBrushCursor` | function | 1427 |
| `cursorShape` | function | 1449 |
| `drawCursorShape` | function | 1466 |
| `cursorToElement` | function | 1481 |
| `handlePoints` | function | 1506 |
| `topMid` | function | 1512 |
| `rotHandle` | function | 1513 |
| `toLocal` | function | 1514 |
| `hitBubble` | function | 1518 |
| `hitHandle` | function | 1525 |
| `syncAutoSize` | function | 1535 |
| `updateCursor` | function | 1543 |
| `multiTapEnd` | function | 1553 |
| `pinchNow` | function | 1563 |
| `cancelDrag` | function | 1568 |
| `pickColor` | function | 1585 |
| `penSide` | function | 1593 |
| `ctrlNow` | const/function | 1751 |
| `startPaintStroke` | function | 1753 |
| `strokeChanged` | const/function | 1836 |
| `axisLock` | function | 1839 |
| `snap45` | function | 1852 |
| `pushPoint` | function | 1857 |
| `ptRow` | function | 1863 |
| `resizeDrag` | function | 1990 |
| `scaleShape` | function | 2011 |
| `releaseTouch` | function | 2023 |
| `finishPaintStroke` | function | 2133 |
| `isPending` | const/function | 2180 |
| `hasPending` | const/function | 2181 |
| `bubbleName` | function | 2182 |
| `select` | function | 2190 |
| `layerExtras` | function | 2210 |
| `setLabel` | function | 2218 |
| `toggleLock` | function | 2225 |
| `setLocked` | const/function | 2235 |
| `toggleIsolate` | function | 2238 |
| `isoOpts` | function | 2250 |
| `visibleCanvas` | function | 2257 |
| `selOpaque` | function | 2263 |
| `newLayerFromVisible` | function | 2279 |
| `mergeDown` | function | 2291 |
| `grpArr` | const/function | 2322 |
| `grpById` | const/function | 2323 |
| `grpMembers` | const/function | 2324 |
| `inMulti` | const/function | 2325 |
| `grpTidy` | function | 2328 |
| `curSet` | function | 2352 |
| `isMultiSet` | const/function | 2365 |
| `layerClick` | function | 2367 |
| `eachWithGroups` | function | 2391 |
| `groupRow` | function | 2402 |
| `layerDrop` | function | 2419 |
| `moveBlock` | function | 2443 |
| `newGroupName` | function | 2455 |
| `groupLayers` | function | 2462 |
| `ungroupLayers` | function | 2484 |
| `leaveGroup` | function | 2498 |
| `deleteSet` | function | 2511 |
| `duplicateSet` | function | 2522 |
| `copySet` | function | 2543 |
| `pasteSet` | function | 2561 |
| `mergeSet` | function | 2590 |
| `groupProps` | function | 2617 |
| `multiProps` | function | 2635 |
| `buildLayers` | function | 2650 |
| `renameLayer` | function | 2711 |
| `dragReorder` | function | 2722 |
| `moveLayer` | function | 2734 |
| `duplicateLayer` | function | 2750 |
| `deleteLayer` | function | 2773 |
| `newPaintLayer` | function | 2795 |
| `emptyPaintLayer` | function | 2809 |
| `rasterizeLayer` | function | 2816 |
| `viewCenterBox` | function | 2829 |
| `addBubble` | function | 2834 |
| `focusText` | function | 2849 |
| `buildProps` | function | 2863 |
| `pageProps` | function | 2882 |
| `cleanDetectedPage` | function | 2914 |
| `cleanDetectedAll` | function | 2932 |
| `paintProps` | function | 2947 |
| `cleanProps` | function | 2964 |
| `textProps` | function | 2982 |
| `richText` | function | 3135 |
| `richSelGet` | function | 3147 |
| `richSelSet` | function | 3157 |
| `richHtml` | function | 3176 |
| `richSet` | function | 3200 |
| `richEditor` | function | 3204 |
| `baseBold` | const/function | 3268 |
| `richBarSync` | function | 3269 |
| `richToggle` | function | 3287 |
| `richApply` | function | 3295 |
| `startTextZone` | function | 3316 |
| `zoneMultiHint` | function | 3329 |
| `zoneUndo` | function | 3338 |
| `showZoneBar` | function | 3352 |
| `finishZoneMulti` | function | 3370 |
| `applyTextZone` | function | 3394 |
| `refreshLayerName` | function | 3420 |
| `reclean` | function | 3424 |
| `buildHistory` | function | 3437 |
| `buildPageList` | function | 3464 |
| `toggleSkip` | function | 3511 |
| `openPage` | function | 3523 |
| `refreshPanels` | function | 3544 |
| `updateDocTab` | function | 3545 |
| `toggleOrig` | function | 3561 |
| `goPage` | function | 3562 |
| `movePage` | function | 3563 |
| `langOpts` | function | 3574 |
| `contextFor` | function | 3577 |
| `translatePage` | function | 3582 |
| `isKept` | const/function | 3614 |
| `keptIds` | const/function | 3615 |
| `applyTranslation` | function | 3616 |
| `setBusy` | const/function | 3630 |
| `skipOk` | const/function | 3631 |
| `translateCurrent` | function | 3632 |
| `detectCurrent` | function | 3639 |
| `translatePending` | function | 3648 |
| `translateAll` | function | 3678 |
| `translateDetected` | function | 3680 |
| `detectAll` | function | 3701 |
| `runAll` | function | 3702 |
| `translateBatches` | function | 3742 |
| `magicErase` | function | 3774 |
| `finishPoly` | function | 3820 |
| `readPoly` | function | 3830 |
| `readRegion` | function | 3836 |
| `exportPage` | function | 3857 |
| `exportPsd` | function | 3863 |
| `exportAll` | function | 3872 |
| `addFiles` | function | 3894 |
| `seriesOf` | const/function | 3911 |
| `chapterLabel` | const/function | 3912 |
| `projTitle` | const/function | 3917 |
| `byChapter` | const/function | 3921 |
| `chaptersOf` | const/function | 3923 |
| `seriesSorted` | const/function | 3924 |
| `loadProjects` | function | 3926 |
| `reloadPages` | function | 3949 |
| `openProject` | function | 3956 |
| `fillSeriesSelect` | function | 3968 |
| `nextChapter` | function | 3975 |
| `newProject` | function | 3979 |
| `editProject` | function | 3991 |
| `deleteProject` | function | 4039 |
| `openSeries` | function | 4053 |
| `openLibrary` | function | 4098 |
| `buildLibrary` | function | 4106 |
| `clearAllPages` | function | 4171 |
| `fillEngineFields` | function | 4187 |
| `readEngineFields` | function | 4205 |
| `fillModeFields` | function | 4214 |
| `pvlMB` | function | 4230 |
| `pvlRefresh` | function | 4231 |
| `pvlDownload` | function | 4256 |
| `openSettings` | function | 4263 |
| `chatgptStatus` | function | 4286 |
| `textCopy` | function | 4352 |
| `copyLayer` | function | 4359 |
| `pasteLayer` | function | 4393 |
| `pasteImage` | function | 4422 |
| `pasteTextBox` | function | 4439 |
| `clipTyping` | const/function | 4448 |
| `clipBlocked` | const/function | 4452 |
| `openLayerCtx` | function | 4471 |
| `isTr` | const/function | 4529 |
| `trList` | const/function | 4530 |
| `trOffset` | function | 4533 |
| `drawTrNums` | function | 4543 |
| `trNumAt` | function | 4559 |
| `toggleNums` | function | 4567 |
| `moveTr` | function | 4576 |
| `closeNumEdit` | function | 4591 |
| `openNumEdit` | function | 4592 |
| `askPx` | function | 4625 |
| `polyTool` | const/function | 4631 |
| `selActive` | const/function | 4632 |
| `polyPath` | function | 4633 |
| `selApply` | function | 4639 |
| `selSet` | function | 4650 |
| `selClear` | function | 4685 |
| `selAll` | function | 4691 |
| `selInvert` | function | 4696 |
| `drawSelOutline` | function | 4703 |
| `selSource` | function | 4711 |
| `copySelection` | function | 4728 |
| `copyVisible` | function | 4740 |
| `selGrow` | function | 4749 |
| `selFeather` | function | 4800 |
| `selTarget` | function | 4811 |
| `selErase` | function | 4823 |
| `selFill` | function | 4833 |
| `selWand` | function | 4843 |
| `transformActive` | function | 4881 |
| `startTransform` | function | 4893 |
| `tfDraw` | function | 4949 |
| `tfPreview` | function | 4957 |
| `tfLocal` | const/function | 4970 |
| `tfWorld` | const/function | 4971 |
| `tfHit` | function | 4972 |
| `tfHover` | function | 4982 |
| `tfDown` | function | 4987 |
| `tfMove` | function | 4991 |
| `drawTfUI` | function | 5010 |
| `showTfBar` | function | 5031 |
| `endTransform` | function | 5042 |
| `startPatchEdit` | function | 5085 |
| `peStrokeStart` | function | 5114 |
| `peStroke` | function | 5124 |
| `peUndo` | function | 5157 |
| `setPeSize` | function | 5169 |
| `drawPeUI` | function | 5177 |
| `showPeBar` | function | 5194 |
| `endPatchEdit` | function | 5214 |
| `startMaskEdit` | function | 5261 |
| `endMaskEdit` | function | 5295 |
| `startMerge` | function | 5341 |
| `mergeTexts` | function | 5348 |
| `txtCollect` | function | 5378 |
| `txtHead` | const/function | 5388 |
| `txtOneLine` | const/function | 5390 |
| `txtRender` | function | 5391 |
| `txtParse` | function | 5409 |
| `txtPlan` | function | 5426 |
| `txtNums` | const/function | 5437 |
| `txtCheck` | function | 5438 |
| `openTexts` | function | 5451 |
| `txtApply` | function | 5456 |
| `hasPage` | const/function | 5492 |
| `hasLayer` | const/function | 5493 |
| `hasSet` | const/function | 5494 |
| `paintSet` | const/function | 5495 |
| `buildMenus` | function | 5623 |
| `fillMenu` | function | 5636 |
| `openMenu` | function | 5650 |
| `openDrawer` | function | 5662 |
| `closeMenu` | function | 5675 |
| `openTr` | function | 5683 |
| `closeTr` | function | 5689 |
| `compact` | const/function | 5704 |
| `setSheet` | function | 5705 |
| `toggleSheet` | const/function | 5711 |
| `layoutMode` | function | 5716 |
| `fitTrBar` | function | 5726 |
| `isTextField` | const/function | 5766 |
| `fitKeyboard` | function | 5767 |
| `loadScript` | function | 5784 |
| `drawQr` | function | 5792 |
| `openLan` | function | 5802 |
| `applyPanels` | function | 5842 |
| `togglePagesPanel` | function | 5849 |
| `toggleDockPanel` | function | 5850 |
| `setCanvasOnly` | function | 5857 |
| `toggleCanvasOnly` | function | 5863 |
| `fsElement` | function | 5876 |
| `toggleFullscreen` | function | 5877 |
| `syncFullscreen` | function | 5887 |
| `keysList` | const/function | 5937 |
| `showKeys` | function | 5938 |
| `togglePenOnly` | function | 5966 |
| `showGestures` | function | 5970 |
| `previousBrush` | function | 6097 |
| `kritaKey` | function | 6105 |
| `clearLayerContent` | function | 6134 |
| `fitWidth` | function | 6149 |
| `saveOpts` | function | 6182 |
| `ocrStatus` | function | 6189 |
| `openOcr` | function | 6195 |
| `renderOcr` | function | 6204 |
| `installOcr` | function | 6291 |
| `checkOcrNeed` | function | 6321 |
| `init` | function | 6351 |
| `otherOf` | const/function | 6397 |
| `syncBase` | function | 6398 |
| `syncPatch` | function | 6402 |
| `mergeRemote` | function | 6413 |
| `syncPull` | function | 6471 |
| `syncRefresh` | function | 6481 |
| `syncIndex` | function | 6488 |
| `lockOwner` | function | 6505 |
| `syncTick` | function | 6508 |
| `syncSoon` | function | 6535 |
| `mkEl` | const/function | 6537 |
| `renderWho` | function | 6539 |
| `openUserDlg` | function | 6567 |

## render.js (63)

| Nombre | Tipo | Línea |
|---|---|---|
| `loadImg` | function | 9 |
| `imgNow` | const/function | 21 |
| `onImageLoaded` | const/function | 22 |
| `bPatches` | const/function | 25 |
| `preload` | function | 26 |
| `normalizeState` | function | 37 |
| `grpOf` | const/function | 50 |
| `shownIn` | const/function | 51 |
| `grpAlpha` | const/function | 52 |
| `fontFamily` | function | 55 |
| `fontWeight` | function | 60 |
| `fontCss` | function | 64 |
| `setSpacing` | function | 67 |
| `wrapWords` | function | 71 |
| `fitRect` | function | 95 |
| `textShapeMode` | function | 106 |
| `shapeOf` | function | 107 |
| `genShape` | function | 116 |
| `fitShape` | function | 150 |
| `fitShapeSkip` | function | 204 |
| `forcedLines` | function | 276 |
| `fitSpread` | function | 287 |
| `polyArea` | function | 355 |
| `zoneBubbles` | function | 360 |
| `fitZones` | function | 373 |
| `layoutZones` | function | 409 |
| `richRanges` | function | 452 |
| `richChars` | function | 453 |
| `richPack` | function | 458 |
| `segStyle` | function | 470 |
| `layoutRich` | function | 482 |
| `layoutText` | function | 557 |
| `layoutKeepLines` | function | 563 |
| `layoutVertical` | function | 583 |
| `drawVertical` | function | 616 |
| `layoutPlain` | function | 633 |
| `isDark` | function | 694 |
| `outlineColor` | function | 698 |
| `withRotation` | function | 707 |
| `maskRect` | function | 725 |
| `drawText` | function | 729 |
| `drawTextRaw` | function | 759 |
| `drawRichLines` | function | 789 |
| `strokePath` | function | 818 |
| `drawStroke` | function | 828 |
| `drawBox` | function | 857 |
| `hasClip` | const/function | 872 |
| `clipMix` | function | 874 |
| `clipGrab` | function | 893 |
| `drawPaintLayer` | function | 903 |
| `render` | function | 947 |
| `renderIso` | function | 987 |
| `liveDst` | function | 1014 |
| `liveReset` | function | 1030 |
| `liveRender` | function | 1037 |
| `psdGroups` | function | 1105 |
| `renderToBlob` | function | 1123 |
| `loadAgPsd` | function | 1134 |
| `mkCanvas` | const/function | 1144 |
| `hexRgb` | const/function | 1145 |
| `psFontName` | function | 1156 |
| `textLayer` | function | 1163 |
| `buildPsd` | function | 1218 |

## brush.js (44)

| Nombre | Tipo | Línea |
|---|---|---|
| `AUTO_TIP` | const/function | 10 |
| `PRESS` | const/function | 11 |
| `BI` | const/function | 14 |
| `brushForStroke` | function | 32 |
| `strokeLength` | function | 39 |
| `pcJitterColor` | function | 45 |
| `brushUrls` | function | 69 |
| `mulberry32` | function | 76 |
| `curveAt` | function | 84 |
| `erf` | function | 97 |
| `newCanvas` | const/function | 103 |
| `pageCanvas` | function | 108 |
| `releaseCanvas` | function | 117 |
| `tipKey` | function | 125 |
| `autoTipCanvas` | function | 128 |
| `imageTip` | function | 168 |
| `tinted` | function | 198 |
| `textureHoles` | function | 211 |
| `part0` | const/function | 233 |
| `strokeKey` | const/function | 237 |
| `brushReady` | function | 240 |
| `sensorValue` | function | 247 |
| `dynValue` | function | 260 |
| `dynMul` | function | 276 |
| `strokeState` | function | 281 |
| `estSize` | function | 293 |
| `spacingPx` | function | 298 |
| `dab` | function | 304 |
| `ldAdd` | function | 435 |
| `advanceStroke` | function | 437 |
| `cropStroke` | function | 473 |
| `drawBrushStroke` | function | 488 |
| `strokeBlit` | function | 540 |
| `cfParallel` | function | 552 |
| `parallelBlit` | function | 556 |
| `PC_DUAL` | const/function | 588 |
| `dualAdvance` | function | 608 |
| `dualCombine` | function | 630 |
| `dualDone` | function | 664 |
| `strokeTexture` | function | 680 |
| `brushPreview` | function | 714 |
| `imageTipOutline` | function | 762 |
| `simplifyLoop` | function | 804 |
| `brushOutlinePath` | function | 822 |

## brushk.js (39)

| Nombre | Tipo | Línea |
|---|---|---|
| `kSpline` | function | 15 |
| `kTransfer` | function | 48 |
| `kCurveAt` | function | 69 |
| `wrap01` | const/function | 73 |
| `wrapPM1` | const/function | 74 |
| `signPZ` | const/function | 75 |
| `kSensorRaw` | function | 82 |
| `kSensor` | function | 117 |
| `kComp` | function | 125 |
| `kSize` | function | 145 |
| `kRotLike` | function | 151 |
| `kHexRgb` | const/function | 159 |
| `kRgbHex` | const/function | 160 |
| `kHsv` | function | 161 |
| `kColor` | function | 182 |
| `kPassCanvas` | function | 210 |
| `kTexPattern` | function | 231 |
| `kAtlasCell` | function | 258 |
| `kSharpFlush` | function | 267 |
| `kCpuTip` | function | 290 |
| `kTinted` | function | 302 |
| `kSpinAngle` | function | 318 |
| `kHatchSep` | function | 324 |
| `kHatch` | function | 336 |
| `kHatchLines` | function | 358 |
| `kDab` | function | 380 |
| `kInfo` | function | 591 |
| `kLerp` | function | 594 |
| `kSpacing` | function | 599 |
| `kStrokeState` | function | 604 |
| `angDiff` | const/function | 627 |
| `kFanStep` | function | 628 |
| `kAdvance` | function | 634 |
| `kSketchTipAlpha` | function | 640 |
| `kSketchAdvance` | function | 657 |
| `kAdvanceDabs` | function | 742 |
| `kMaskComposite` | function | 836 |
| `kCrop` | function | 851 |
| `drawBrushStrokeK` | function | 860 |

## kgl.js (16)

| Nombre | Tipo | Línea |
|---|---|---|
| `kgProg` | function | 129 |
| `kglInit` | function | 143 |
| `kgTexture` | function | 192 |
| `kgImageTex` | function | 201 |
| `kgTarget` | function | 220 |
| `kgClear` | function | 226 |
| `kglWorth` | function | 234 |
| `kglBegin` | function | 241 |
| `kglEnd` | function | 259 |
| `kglDab` | function | 274 |
| `kglFlush` | function | 293 |
| `kglMask` | function | 330 |
| `kglCopyOut` | function | 354 |
| `kglParallel` | function | 384 |
| `kgPaste` | function | 428 |
| `kglReset` | function | 437 |

## smudge.js (14)

| Nombre | Tipo | Línea |
|---|---|---|
| `SM_HALTON` | const/function | 10 |
| `smInit` | function | 137 |
| `smTex` | function | 175 |
| `smFbo` | function | 188 |
| `smBegin` | function | 195 |
| `smTipTex` | function | 209 |
| `smRect` | function | 215 |
| `smHex` | const/function | 221 |
| `smDab` | function | 224 |
| `smShow` | function | 297 |
| `smPick` | function | 320 |
| `smTool` | function | 379 |
| `smEnd` | function | 409 |
| `smLive` | function | 418 |

## raster.js (22)

| Nombre | Tipo | Línea |
|---|---|---|
| `isRaster` | const/function | 14 |
| `rsKey` | const/function | 15 |
| `rsUid` | const/function | 16 |
| `rasterUrl` | function | 17 |
| `rsEntry` | function | 19 |
| `rasterCanvas` | function | 31 |
| `rsSeek` | function | 38 |
| `rsLoad` | function | 59 |
| `rsEnsure` | function | 93 |
| `rsCopy` | function | 101 |
| `rsApply` | function | 103 |
| `rsTrim` | function | 123 |
| `strokeRect` | function | 136 |
| `rsBakeStroke` | function | 156 |
| `rsBakePending` | function | 192 |
| `rsClear` | function | 201 |
| `rsSetFrom` | function | 205 |
| `canvasPng` | const/function | 216 |
| `rsUpload` | function | 217 |
| `rsSync` | function | 227 |
| `rsMissing` | function | 255 |
| `rsForget` | function | 262 |

## krita.js (10)

| Nombre | Tipo | Línea |
|---|---|---|
| `ptSub` | const/function | 12 |
| `mixPt` | function | 14 |
| `isNull` | const/function | 19 |
| `lineIntersect` | function | 21 |
| `StrokeSmoother` | class | 30 |
| `toLin` | const/function | 220 |
| `toSrgb` | const/function | 221 |
| `rgbToHsy` | function | 222 |
| `hsyToRgb` | function | 245 |
| `stepLuminosity` | function | 260 |

## palette.js (27)

| Nombre | Tipo | Línea |
|---|---|---|
| `recentBrushes` | function | 13 |
| `noteRecentBrush` | function | 19 |
| `paletteBrushes` | function | 26 |
| `presetLayout` | function | 33 |
| `presetSlot` | function | 113 |
| `noteRecentColor` | function | 129 |
| `histSorted` | function | 137 |
| `histAt` | function | 146 |
| `hueRGB` | function | 154 |
| `toHex` | const/function | 158 |
| `palFromHex` | function | 159 |
| `palHex` | const/function | 168 |
| `triVerts` | function | 169 |
| `drawColor` | function | 174 |
| `palPick` | function | 228 |
| `syncPalFg` | function | 248 |
| `palDrag` | function | 255 |
| `palDragEnd` | function | 275 |
| `buildPalette` | function | 278 |
| `placeKnob` | function | 382 |
| `syncHistBtn` | function | 387 |
| `syncBar` | function | 388 |
| `syncSide` | function | 393 |
| `buildSlots` | function | 403 |
| `palTagMenu` | function | 444 |
| `openPalette` | function | 472 |
| `closePalette` | function | 486 |

## tags.js (23)

| Nombre | Tipo | Línea |
|---|---|---|
| `allBrushes` | const/function | 12 |
| `brushTagsOf` | function | 13 |
| `tagKey` | const/function | 17 |
| `hasTag` | const/function | 18 |
| `isFav` | const/function | 19 |
| `byName` | const/function | 20 |
| `allTags` | function | 22 |
| `brushesWithTag` | function | 35 |
| `tagLabel` | const/function | 36 |
| `setTags` | function | 38 |
| `tagOp` | function | 42 |
| `refreshTags` | function | 48 |
| `seedTags` | function | 52 |
| `closeTagMenu` | function | 60 |
| `popMenu` | function | 61 |
| `menuItem` | function | 75 |
| `menuSep` | const/function | 84 |
| `brushTagMenu` | function | 85 |
| `decorateBrushItem` | function | 107 |
| `afterTagChange` | function | 119 |
| `tagBar` | function | 127 |
| `tagChips` | function | 154 |
| `importKritaTags` | function | 174 |

## kslider.js (2)

| Nombre | Tipo | Línea |
|---|---|---|
| `ksAll` | function | 13 |
| `ksUpgrade` | function | 17 |

## addons.js (1)

| Nombre | Tipo | Línea |
|---|---|---|
| `Addons` | const/function | 18 |


## Cargador de complementos (`addons.js`)

| Nombre | Uso |
|---|---|
| `Addons.register({id, setup})` | registra la parte de interfaz |
| `Addons.openDocs()` | abre la documentación para desarrolladores |
| `Addons.openGuide()` | abre la guía de plugins |
| `Addons.openScaffold()` | abre el creador de addons |
| `Addons.openAdmin()` | abre el administrador |
| `Craft` | objeto con el estado y las funciones reales |
| `Craft.addMenuItem(menu, item)` | añade una acción a un menú |
| `Craft.addTool({id,name,tip,icon,onclick})` | añade un botón a la caja de herramientas |
| `Craft.wrap(nombreGlobal, wrapper)` | envuelve una función global |
| `Craft.on(evento, fn)` / `Craft.emit` | eventos |
| `Craft.dialog(titulo, html, botones)` | diálogo modal |
| `Craft.api(ruta, opciones)` | fetch con cabeceras |
| `Craft.S` / `Craft.MENUS` / `Craft.TOOLS` | estado y listas reales |
| `Craft.curPage()` / `stateForSave` / `commit` | página y guardado |
| `Craft.toast` / `status` / `esc` / `uid` / `asset` | utilidades |

Las funciones internas de `addons.js` están dentro de un IIFE; para modificarlas hay que parchear el
archivo. Lo normal es usar `Craft` y `Addons`.
