// Грешка с HTTP статус и по желание грешки по полета. Връща се на клиента като JSON.
export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}
