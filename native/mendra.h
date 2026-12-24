// What a compiled Mendra program may use. Kept free of system headers, so programs compile without any installed.
typedef unsigned long long V; // every value: a number, or a tag in the bits that no real number uses
typedef struct Type { const char *name; int n; const char *const *fields; int choice; const char *const *specs; } Type;
typedef struct Rule { const char *outcome; V (*when)(V, V); V (*because)(V, V); V (*effects)(V, V); } Rule;
typedef struct Repair { const char *from, *to; V (*effects)(V, V, V, V); } Repair; // outcomes joined with spaces; to is "" for "changes"
#define NIL 0xFFF9000000000000ULL
#define FALSE_ 0xFFF9000000000001ULL
#define TRUE_ 0xFFF9000000000002ULL
#define UNSET 0xFFF9000000000003ULL
#define PTAG 0xFFFA000000000000ULL
static inline double D(V v) { union { V v; double d; } u; u.v = v; return u.d; }
static inline V N(double d) { union { V v; double d; } u; u.d = d; return u.v; }
#define B(x) ((x) ? TRUE_ : FALSE_)
typedef struct Rec { unsigned kind, n; const Type *t; V v[]; } Rec;
typedef struct Fn { unsigned kind, n; void *f; V e[]; } Fn;
#define P(v) ((void *)((v) & 0xFFFFFFFFFFFFULL))
#define SLOT(r, i) (((Rec *)P(r))->v[i])
#define ISTAG(r, ty) ((r) != NIL && ((Rec *)P(r))->t == (ty))
#define ENV(i) (((Fn *)P(self))->e[i])
#define BOX(b) (*(V *)((char *)P(b) + 8))
void rt_crash(const char *msg, int pos) __attribute__((noreturn));
void rt_fail(V msg) __attribute__((noreturn));
static inline double rt_int(double d, int pos) { if (!(d <= 9007199254740991.0 && d >= -9007199254740991.0)) rt_crash("This whole number became too large", pos); return d; }
static inline V rt_global(V v, const char *name) { extern void rt_early(const char *); if (v == UNSET) rt_early(name); return v; }
V rt_str(const char *s, int n); V rt_day(const char *s); V rt_money(const char *s); V rt_box(V v); void rt_roots(V *from, int n);
V rt_text(int n, V *v); V rt_list(int n, V *v); V rt_map(int n, V *v); V rt_rec(const Type *t, V *v); V rt_with(V r, int n, V *v); V rt_fn(void *f, int n, V *v);
int rt_list_n(V l); V rt_list_get(V l, int i); int rt_eq(V a, V b); double rt_cmp(V a, V b, int pos); int rt_is(V v, const char *outcome); V rt_id(V h);
void rt_say(V v); int rt_testing(void); void rt_expect(int ok, const char *src, int pos, int both, V a, V b); void rt_unmatched(int pos) __attribute__((noreturn));
V rt_rescue(V body, V other); int rt_old_on(void); void rt_old_off(int s); V rt_start(void *f, int n, V *v); V rt_wait(V t);
V rt_at(V l, V i, int p); V rt_some(V v, int p); V rt_negM(V a); V rt_div(V a, V b, int p); V rt_mod(V a, V b, int p); V rt_idiv(V a, V b, int p); V rt_concat(V a, V b); V rt_addD(V d, V n); V rt_subD(V a, V b);
V rt_addM(V a, V b, int p); V rt_subM(V a, V b, int p); V rt_mulM(V a, V x, int p); V rt_divM(V a, V x, int p); V rt_ratioM(V a, V b, int p);
void rt_factType(const char *name, int n, const char *const *fields); void rt_decision(const char *name, const char *hash, V (*affects)(V, V), int nr, const Rule *r, int np, const Repair *p);
V rt_fact(const char *t, V id, int n, const char *const *names, V *v, int pos); V rt_get(V h, V name); V rt_findFact(V t, V id); V rt_allFacts(V t); V rt_decide(V name, V h, V on, int pos); V rt_reason(V name, V h); V rt_effect(V kind, V party, V amount, V note); V rt_correct(V h, V field, V value, V on, V why, int pos);
const char *rt_c_text(V v); V rt_from_c(const char *s);
V s_text(V a); V s_int(V a); V s_float(V a); V s_date(V a); V s_abs(V a); V s_min(V a, V b); V s_max(V a, V b); V s_sqrt(V a); V s_pow(V a, V b); V s_sin(V a); V s_cos(V a); V s_log(V a); V s_floor(V a); V s_ceil(V a); V s_round(V a); V s_range(V a, V b); V s_interest(V a, V b, V c, V d); V s_to_json(V a); V s_parse_json(V a);
V s_today(void); V s_clock(void); V s_random(void); V s_args(void); V s_ask(V a); V s_env(V a); V s_read_file(V a); V s_write_file(V a, V b); V s_file_exists(V a); V s_serve(V a, V b, V c, V d, V e, V f, V g, V h); V s_fetch(V a, V b, V c, V d, V e, V f); V s_sleep(V a); V s_wait_all(V a);
V rt_sql(int n, V *v); V rt_html(int n, V *v); V rt_sqlList(V l, V type);
V s_from_json(V a, V b); V s_connect(V a); V s_Database_all(V a, V b, V c); V s_Database_one(V a, V b, V c); V s_Database_run(V a, V b); V s_Database_script(V a, V b); V s_Database_transaction(V a, V b); V s_Database_close(V a); V s_unsafe_sql(V a); V s_unsafe_html(V a); V s_join_html(V a); V s_html_response(V a, V b); V s_json_response(V a, V b); V s_redirect(V a); V s_parse_form(V a); V s_cookie(V a, V b);
V s_hash_password(V a); V s_check_password(V a, V b); V s_sha256(V a); V s_hmac_sha256(V a, V b); V s_same_secret(V a, V b); V s_random_token(V a); V s_uuid(void); V s_to_base64(V a); V s_from_base64(V a); V s_url_encode(V a); V s_url_decode(V a); V s_iso_time(V a); V s_parse_time(V a); V s_parse_csv(V a, V b); V s_to_csv(V a, V b);
V s_append_file(V a, V b); V s_delete_file(V a); V s_make_folder(V a); V s_list_files(V a); V s_is_folder(V a); V s_run_command(V a, V b, V c); V s_warn(V a); V s_exit(V a); V s_Text_index_of(V a, V b); V s_Text_matches(V a, V b); V s_Text_find_all(V a, V b); V s_Text_capture(V a, V b); V s_Text_replace_pattern(V a, V b, V c); V s_Float_fixed(V a, V b);
V s_List_take(V a, V b); V s_List_drop(V a, V b); V s_List_count(V a, V b); V s_List_chunk(V a, V b); V s_List_flatten(V a); V s_List_zip(V a, V b); V s_Map_pairs(V a);
V s_Request_param(V a, V b); V s_Request_header(V a, V b); V s_Request_token(V a); V s_to_bytes(V a); V s_bytes_from_base64(V a); V s_Bytes_length(V a); V s_Bytes_slice(V a, V b, V c); V s_Bytes_text(V a); V s_Bytes_base64(V a); V s_Bytes_sha256(V a); V s_read_bytes(V a); V s_write_bytes(V a, V b); V s_bytes_response(V a, V b, V c); V s_parse_upload(V a); V s_serve_file(V a, V b, V c); V s_open_socket(V a, V b, V c); V s_Socket_send(V a, V b); V s_Socket_send_bytes(V a, V b); V s_Socket_receive(V a); V s_Socket_receive_bytes(V a); V s_Socket_close(V a); V s_make_jwt(V a, V b, V c); V s_read_jwt(V a, V b, V c); V s_connect_redis(V a); V s_Redis_get(V a, V b); V s_Redis_set(V a, V b, V c, V d); V s_Redis_delete(V a, V b); V s_Redis_add(V a, V b, V c); V s_Redis_expire(V a, V b, V c); V s_Redis_push(V a, V b, V c); V s_Redis_pop(V a, V b, V c); V s_Redis_publish(V a, V b, V c); V s_Redis_subscribe(V a, V b, V c); V s_Redis_command(V a, V b); V s_Redis_close(V a); V s_connect_mongo(V a); V s_Mongo_insert(V a, V b, V c); V s_Mongo_update(V a, V b, V c, V d); V s_Mongo_delete(V a, V b, V c); V s_Mongo_count(V a, V b, V c); V s_Mongo_command(V a, V b); V s_Mongo_close(V a); V s_parallel(V a, V b); V s_cores(void); V s_Mongo_find(V a, V b, V c, V d, V e, V f); V s_Mongo_one(V a, V b, V c, V d); V s_json_value(V a); V rt_json_obj(int n, V *v); V rt_json_arr(int n, V *v);
V s_balance(V a, V b); V s_notices(V a); V s_reviews(void); V s_beyond_repair(void); V s_recheck(V a); V s_history(void); V s_instructions(void); V s_mark_done(V a);
V s_Text_length(V a); V s_Text_is_empty(V a); V s_Text_upper(V a); V s_Text_lower(V a); V s_Text_trim(V a); V s_Text_split(V a, V b); V s_Text_contains(V a, V b); V s_Text_starts_with(V a, V b); V s_Text_ends_with(V a, V b); V s_Text_replace(V a, V b, V c); V s_Text_slice(V a, V b, V c); V s_Text_chars(V a); V s_Text_lines(V a); V s_Text_repeat(V a, V b); V s_Text_pad_left(V a, V b, V c); V s_Text_pad_right(V a, V b, V c);
V s_List_length(V a); V s_List_is_empty(V a); V s_List_first(V a); V s_List_last(V a); V s_List_at(V a, V b); V s_List_add(V a, V b); V s_List_map(V a, V b); V s_List_keep(V a, V b); V s_List_fold(V a, V b, V c); V s_List_any(V a, V b); V s_List_all(V a, V b); V s_List_find(V a, V b); V s_List_contains(V a, V b); V s_List_sort(V a); V s_List_sort_by(V a, V b); V s_List_reverse(V a); V s_List_join(V a, V b); V s_List_slice(V a, V b, V c); V s_List_unique(V a); V s_List_total(V a, V b); V s_List_group_by(V a, V b);
V s_Map_length(V a); V s_Map_get(V a, V b); V s_Map_put(V a, V b, V c); V s_Map_remove(V a, V b); V s_Map_has(V a, V b); V s_Map_keys(V a); V s_Map_values(V a);
V s_Date_year(V a); V s_Date_month(V a); V s_Date_day(V a); V s_Date_weekday(V a); V s_Money_currency(V a);
V s_Json_get(V a, V b); V s_Json_text(V a); V s_Json_int(V a); V s_Json_float(V a); V s_Json_bool(V a); V s_Json_list(V a);
typedef struct Program { const char *const *files; const char *const *sources; int nfiles; void (*init)(void); void (*main)(void); void (*const *tests)(void); const char *const *test_names; int ntests; const Type *const *types; } Program;
