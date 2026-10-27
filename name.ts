
@Injectable()
export class XsrfInterceptor implements HttpInterceptor {
  intercept(req: HttpRequest<unknown>, next: HttpHandler) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next.handle(req);
    const token = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/)?.[1];
    if (!token) return next.handle(req);
    return next.handle(req.clone({
      withCredentials: true,
      setHeaders: { 'X-XSRF-TOKEN': decodeURIComponent(token) }
    }));
  }
}


{ provide: HTTP_INTERCEPTORS, useClass: XsrfInterceptor, multi: true },
