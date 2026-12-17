import { onRequestGet as __api_account_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\account.js"
import { onRequestOptions as __api_account_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\account.js"
import { onRequestPost as __api_account_js_onRequestPost } from "E:\\OPUS WEB WPA\\functions\\api\\account.js"
import { onRequestGet as __api_home_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\home.js"
import { onRequestOptions as __api_home_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\home.js"
import { onRequestPost as __api_home_js_onRequestPost } from "E:\\OPUS WEB WPA\\functions\\api\\home.js"
import { onRequestOptions as __api_library_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\library.js"
import { onRequestPost as __api_library_js_onRequestPost } from "E:\\OPUS WEB WPA\\functions\\api\\library.js"
import { onRequestGet as __api_lyrics_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\lyrics.js"
import { onRequestOptions as __api_lyrics_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\lyrics.js"
import { onRequestGet as __api_next_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\next.js"
import { onRequestOptions as __api_next_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\next.js"
import { onRequestOptions as __api_oauth_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\oauth.js"
import { onRequestPost as __api_oauth_js_onRequestPost } from "E:\\OPUS WEB WPA\\functions\\api\\oauth.js"
import { onRequestGet as __api_search_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\search.js"
import { onRequestOptions as __api_search_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\search.js"
import { onRequestGet as __api_stream_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"
import { onRequestHead as __api_stream_js_onRequestHead } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"
import { onRequestOptions as __api_stream_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"
import { onRequestPost as __api_stream_js_onRequestPost } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"

export const routes = [
    {
      routePath: "/api/account",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_account_js_onRequestGet],
    },
  {
      routePath: "/api/account",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_account_js_onRequestOptions],
    },
  {
      routePath: "/api/account",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_account_js_onRequestPost],
    },
  {
      routePath: "/api/home",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_home_js_onRequestGet],
    },
  {
      routePath: "/api/home",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_home_js_onRequestOptions],
    },
  {
      routePath: "/api/home",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_home_js_onRequestPost],
    },
  {
      routePath: "/api/library",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_library_js_onRequestOptions],
    },
  {
      routePath: "/api/library",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_library_js_onRequestPost],
    },
  {
      routePath: "/api/lyrics",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_lyrics_js_onRequestGet],
    },
  {
      routePath: "/api/lyrics",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_lyrics_js_onRequestOptions],
    },
  {
      routePath: "/api/next",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_next_js_onRequestGet],
    },
  {
      routePath: "/api/next",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_next_js_onRequestOptions],
    },
  {
      routePath: "/api/oauth",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_oauth_js_onRequestOptions],
    },
  {
      routePath: "/api/oauth",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_oauth_js_onRequestPost],
    },
  {
      routePath: "/api/search",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_search_js_onRequestGet],
    },
  {
      routePath: "/api/search",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_search_js_onRequestOptions],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_stream_js_onRequestGet],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "HEAD",
      middlewares: [],
      modules: [__api_stream_js_onRequestHead],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_stream_js_onRequestOptions],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_stream_js_onRequestPost],
    },
  ]