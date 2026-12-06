// The author page of an author (the name is the one the API gives, never free text put into the path unencoded).
export const authorPath = name => '/patches/authors/' + encodeURIComponent(name);
