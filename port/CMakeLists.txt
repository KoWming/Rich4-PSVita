cmake_minimum_required(VERSION 3.16)

# ---------------------------------------------------------------------------
# RichMan 4 Remake -> PS Vita native runtime (vita2d / SceGxm + QuickJS-ng)
#   Vita:    cmake -S port -B port/build-vita -DCMAKE_TOOLCHAIN_FILE=$VITASDK/share/vita.toolchain.cmake
#   Desktop: cmake -S port -B port/build-desktop -DR4_DESKTOP=ON
# ---------------------------------------------------------------------------
set(R4_PROJECT_ROOT ${CMAKE_CURRENT_SOURCE_DIR})

set(R4_VERSION_FILE "${CMAKE_CURRENT_SOURCE_DIR}/../VERSION")
if(EXISTS "${R4_VERSION_FILE}")
  file(STRINGS "${R4_VERSION_FILE}" _r4_ver_lines LIMIT_COUNT 1)
  list(GET _r4_ver_lines 0 R4_RELEASE_VERSION)
  string(STRIP "${R4_RELEASE_VERSION}" R4_RELEASE_VERSION)
  string(REGEX REPLACE "^[vV]" "" R4_RELEASE_VERSION "${R4_RELEASE_VERSION}")
else()
  set(R4_RELEASE_VERSION "1.0.0")
endif()

if(R4_RELEASE_VERSION MATCHES "^([0-9]+)\\.([0-9]+)\\.([0-9]+)")
  math(EXPR _r4_vmaj "${CMAKE_MATCH_1}")
  math(EXPR _r4_vmin "${CMAKE_MATCH_2}")
  math(EXPR _r4_vpat "${CMAKE_MATCH_3}")
  if(_r4_vmaj GREATER 99)
    set(_r4_vmaj 99)
  endif()
  if(_r4_vmin LESS 10 AND _r4_vpat LESS 10)
    math(EXPR _r4_vsub "${_r4_vmin} * 10 + ${_r4_vpat}")
  else()
    set(_r4_vsub "${_r4_vmin}")
    if(_r4_vsub GREATER 99)
      set(_r4_vsub 99)
    endif()
  endif()
  if(_r4_vmaj LESS 10)
    set(_r4_vmaj_s "0${_r4_vmaj}")
  else()
    set(_r4_vmaj_s "${_r4_vmaj}")
  endif()
  if(_r4_vsub LESS 10)
    set(_r4_vsub_s "0${_r4_vsub}")
  else()
    set(_r4_vsub_s "${_r4_vsub}")
  endif()
  set(R4_VITA_SFO_VERSION "${_r4_vmaj_s}.${_r4_vsub_s}")
elseif(R4_RELEASE_VERSION MATCHES "^([0-9]+)\\.([0-9]+)")
  math(EXPR _r4_vmaj "${CMAKE_MATCH_1}")
  math(EXPR _r4_vmin "${CMAKE_MATCH_2}")
  if(_r4_vmaj GREATER 99)
    set(_r4_vmaj 99)
  endif()
  if(_r4_vmin GREATER 99)
    set(_r4_vmin 99)
  endif()
  if(_r4_vmaj LESS 10)
    set(_r4_vmaj_s "0${_r4_vmaj}")
  else()
    set(_r4_vmaj_s "${_r4_vmaj}")
  endif()
  if(_r4_vmin LESS 10)
    set(_r4_vmin_s "0${_r4_vmin}")
  else()
    set(_r4_vmin_s "${_r4_vmin}")
  endif()
  set(R4_VITA_SFO_VERSION "${_r4_vmaj_s}.${_r4_vmin_s}")
else()
  set(R4_VITA_SFO_VERSION "01.00")
endif()

if(NOT R4_DESKTOP AND NOT DEFINED CMAKE_TOOLCHAIN_FILE AND DEFINED ENV{VITASDK})
  set(CMAKE_TOOLCHAIN_FILE "$ENV{VITASDK}/share/vita.toolchain.cmake" CACHE PATH "toolchain file")
endif()

project(rich4_vita C)

if(NOT R4_DESKTOP AND CMAKE_SYSTEM_PROCESSOR STREQUAL "armv7-a")
  set(R4_IS_VITA TRUE)
endif()

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS ON)

# --- QuickJS-ng static core (MIT) ------------------------------------------
set(QUICKJS_SOURCE ${R4_PROJECT_ROOT}/third_party/quickjs-ng)
if(NOT EXISTS ${QUICKJS_SOURCE}/quickjs.c)
  message(FATAL_ERROR "third_party/quickjs-ng missing")
endif()

add_library(qjs STATIC
  ${QUICKJS_SOURCE}/dtoa.c
  ${QUICKJS_SOURCE}/libregexp.c
  ${QUICKJS_SOURCE}/libunicode.c
  ${QUICKJS_SOURCE}/quickjs.c)
target_include_directories(qjs PUBLIC ${QUICKJS_SOURCE})
target_compile_definitions(qjs PRIVATE _GNU_SOURCE QUICKJS_NG_BUILD)
target_compile_options(qjs PRIVATE
  -O3
  -funsigned-char
  -Wno-sign-compare
  -Wno-implicit-fallthrough
  -Wno-unused-parameter
  -Wno-unused-but-set-variable
  -Wno-missing-field-initializers)
if(R4_IS_VITA)
  target_compile_definitions(qjs PRIVATE NDEBUG)
  target_compile_options(qjs PRIVATE -mcpu=cortex-a9 -mtune=cortex-a9 -mfpu=neon -mfloat-abi=hard)
endif()
target_link_libraries(qjs PUBLIC m -pthread)

# --- RichMan 4 native application ------------------------------------------
set_source_files_properties(
  runtime/render_vita2d.c
  PROPERTIES COMPILE_OPTIONS "-fno-fast-math;-ffp-contract=off")

set(R4_GAME_SRC
  runtime/rf3_profile.c
  runtime/rf3_font.c
  runtime/r4_pak.c
  runtime/r4_img.c
  runtime/r4_tex_worker.c
  app/game_main.c)

set(R4_ASSETS ${CMAKE_CURRENT_SOURCE_DIR}/assets)

if(R4_IS_VITA)
  include("$ENV{VITASDK}/share/vita.cmake" REQUIRED)
  set(VITA_APP_NAME "大富翁4 高清重制版")
  set(VITA_TITLEID "RICH4VT01")
  set(VITA_VERSION "${R4_VITA_SFO_VERSION}")
  # Enable +109 MiB extended MAIN RAM mode (~365 MiB total user RAM on PS Vita)
  set(VITA_MKSFOEX_FLAGS "${VITA_MKSFOEX_FLAGS} -d ATTRIBUTE2=12")

  add_executable(rich4_game
    ${R4_GAME_SRC}
    runtime/render_vita2d.c
    runtime/audio_vita.c
    third_party/stb_vorbis.c
    third_party/minimp3_impl.c
    platform/platform_vita.c
    vita/vita_runtime.c)
  target_include_directories(rich4_game PRIVATE runtime app third_party)
  target_compile_definitions(rich4_game PRIVATE __VITA_PORT__=1 NDEBUG RF3_RENDERER_HAS_BATCH=1 R4_USE_NATIVE_CODECS=1)
  target_compile_options(rich4_game PRIVATE -O3 -mcpu=cortex-a9 -mtune=cortex-a9 -mfpu=neon -mfloat-abi=hard -fno-strict-aliasing -fno-exceptions)
  target_link_libraries(rich4_game
    qjs vita2d jpeg png16 z
    SceGxm_stub SceDisplay_stub SceCtrl_stub SceTouch_stub SceMotion_stub
    SceAudio_stub ScePower_stub SceAppUtil_stub SceCommonDialog_stub
    SceKernelDmacMgr_stub SceAppMgr_stub SceIofilemgr_stub SceSysmem_stub
    SceKernelThreadMgr_stub SceProcessmgr_stub SceRtc_stub
    m c -pthread)
  target_link_options(rich4_game PRIVATE
    -Wl,-q
    -Wl,--wrap=sceGxmBeginScene
    -Wl,--wrap=sceGxmEndScene
    -Wl,--wrap=sceGxmDisplayQueueAddEntry)

  vita_create_self(rich4_game.self rich4_game)

  file(REMOVE_RECURSE ${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean)
  file(COPY ${CMAKE_CURRENT_SOURCE_DIR}/sce_sys DESTINATION ${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean
       PATTERN ".DS_Store" EXCLUDE
       PATTERN "._*" EXCLUDE
       PATTERN "Thumbs.db" EXCLUDE
       PATTERN "desktop.ini" EXCLUDE)

  set(R4_VPK_FILES
    FILE ${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean/sce_sys sce_sys
    FILE ${R4_ASSETS}/font_atlas.bin assets/font_atlas.bin
    FILE ${R4_ASSETS}/prelude.js assets/prelude.js
    FILE ${R4_ASSETS}/rich4_bundle.js assets/rich4_bundle.js)

  if(EXISTS "${R4_ASSETS}/rich4_bundle.qbc")
    list(APPEND R4_VPK_FILES FILE ${R4_ASSETS}/rich4_bundle.qbc assets/rich4_bundle.qbc)
  endif()

  if(EXISTS "${R4_ASSETS}/rich4.pak")
    list(APPEND R4_VPK_FILES FILE ${R4_ASSETS}/rich4.pak assets/rich4.pak)
  endif()

  if(EXISTS "${R4_ASSETS}/hd_ui/panel92_hd.jpg")
    list(APPEND R4_VPK_FILES FILE ${R4_ASSETS}/hd_ui/panel92_hd.jpg assets/hd_ui/panel92_hd.jpg)
  endif()

  vita_create_vpk(rich4_game.vpk ${VITA_TITLEID} rich4_game.self
    VERSION ${VITA_VERSION}
    NAME "${VITA_APP_NAME}"
    ${R4_VPK_FILES})
else()
  add_executable(rich4_game
    ${R4_GAME_SRC}
    runtime/render_sw.c
    runtime/audio_stub.c
    third_party/stb_vorbis.c
    third_party/minimp3_impl.c
    platform/platform_desktop.c
    desktop/host_runtime.c)
  target_include_directories(rich4_game PRIVATE runtime app third_party)
  target_compile_definitions(rich4_game PRIVATE __VITA_PORT__=0 RF3_RENDERER_HAS_BATCH=0)
  target_compile_options(rich4_game PRIVATE -O3)
  target_link_libraries(rich4_game qjs z m -pthread)
endif()
