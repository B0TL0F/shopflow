# Stage 1: build the static site
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG APP_VERSION=local
RUN VITE_APP_VERSION=$APP_VERSION npm run build

# Stage 2: serve it with NGINX, running as a normal user.
# Alpine's own NGINX package gets security fixes sooner than the official NGINX image.
FROM alpine:3.24
RUN apk upgrade --no-cache && apk add --no-cache nginx
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 10001
EXPOSE 8080
CMD ["nginx", "-e", "/dev/stderr", "-g", "daemon off;"]
