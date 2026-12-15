/* NovaOS host-side JDBC runner (used by tools/lib/host-db.mjs).
 * Invoked via Java source-file mode with a driver jar on the classpath.
 * All connection fields / SQL are passed as base64 command-line arguments to
 * avoid shell quoting issues; output is a single JSON object on stdout.
 */
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Base64;

public class JdbcRunner {
    private static final PrintStream OUT = new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8);

    private static String dec(String s) {
        if ("-".equals(s)) return "";
        try { return new String(Base64.getDecoder().decode(s == null ? "" : s), StandardCharsets.UTF_8); }
        catch (Exception e) { return ""; }
    }
    private static String esc(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                case '\b': b.append("\\b"); break;
                case '\f': b.append("\\f"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }
    private static String valueText(Object v) {
        if (v == null) return null;
        if (v instanceof byte[]) return Base64.getEncoder().encodeToString((byte[]) v);
        return String.valueOf(v);
    }
    private static void loadDriver(String url) {
        String[] classes = {
            "com.mysql.cj.jdbc.Driver",
            "org.postgresql.Driver",
            "com.microsoft.sqlserver.jdbc.SQLServerDriver",
            "oracle.jdbc.OracleDriver",
            "dm.jdbc.driver.DmDriver",
        };
        for (String c : classes) {
            try { Class.forName(c); } catch (Throwable ignored) { }
        }
    }
    private static String errorJson(String action, Throwable e, long start) {
        StringBuilder b = new StringBuilder();
        b.append("{\"ok\":false,\"action\":").append(esc(action));
        b.append(",\"error\":").append(esc(String.valueOf(e.getMessage() == null ? e.toString() : e.getMessage())));
        if (e instanceof SQLException) {
            SQLException se = (SQLException) e;
            b.append(",\"sqlState\":").append(esc(se.getSQLState()));
            b.append(",\"errorCode\":").append(se.getErrorCode());
        }
        b.append(",\"elapsedMs\":").append(System.currentTimeMillis() - start).append("}");
        return b.toString();
    }

    public static void main(String[] args) {
        long start = System.currentTimeMillis();
        String action = args.length > 0 ? args[0] : "query";
        try {
            if (args.length < 5) throw new IllegalArgumentException("JdbcRunner requires action,url,user,password,sql");
            String url = dec(args[1]);
            String user = dec(args[2]);
            String pass = dec(args[3]);
            String sql = dec(args[4]);
            int maxRows = 500;
            if (args.length > 5) {
                try { maxRows = Math.max(1, Integer.parseInt(args[5])); } catch (Exception ignored) { }
            }
            loadDriver(url);
            try (Connection conn = DriverManager.getConnection(url, user, pass)) {
                if ("test".equals(action)) {
                    java.sql.DatabaseMetaData md = conn.getMetaData();
                    OUT.println("{\"ok\":true,\"action\":\"test\""
                        + ",\"databaseProductName\":" + esc(md.getDatabaseProductName())
                        + ",\"databaseProductVersion\":" + esc(md.getDatabaseProductVersion())
                        + ",\"jdbcVersion\":" + esc(md.getJDBCMajorVersion() + "." + md.getJDBCMinorVersion())
                        + ",\"elapsedMs\":" + (System.currentTimeMillis() - start) + "}");
                    return;
                }
                if (sql.trim().isEmpty()) throw new IllegalArgumentException("SQL 为空");
                try (Statement st = conn.createStatement()) {
                    boolean hasRows = st.execute(sql);
                    if (hasRows) {
                        try (ResultSet rs = st.getResultSet()) {
                            ResultSetMetaData md = rs.getMetaData();
                            int cols = md.getColumnCount();
                            StringBuilder b = new StringBuilder();
                            b.append("{\"ok\":true,\"action\":\"query\",\"columns\":[");
                            for (int i = 1; i <= cols; i++) {
                                if (i > 1) b.append(',');
                                b.append("{\"name\":").append(esc(md.getColumnLabel(i)))
                                    .append(",\"type\":").append(esc(md.getColumnTypeName(i))).append('}');
                            }
                            b.append("],\"rows\":[");
                            int count = 0;
                            boolean truncated = false;
                            while (rs.next()) {
                                if (count >= maxRows) { truncated = true; break; }
                                if (count > 0) b.append(',');
                                b.append('[');
                                for (int i = 1; i <= cols; i++) {
                                    if (i > 1) b.append(',');
                                    b.append(esc(valueText(rs.getObject(i))));
                                }
                                b.append(']');
                                count++;
                            }
                            b.append("],\"rowCount\":").append(count)
                                .append(",\"truncated\":").append(truncated)
                                .append(",\"updateCount\":null")
                                .append(",\"elapsedMs\":").append(System.currentTimeMillis() - start).append('}');
                            OUT.println(b.toString());
                            return;
                        }
                    }
                    long updateCount = st.getUpdateCount();
                    OUT.println("{\"ok\":true,\"action\":\"query\",\"columns\":[],\"rows\":[],\"rowCount\":0,"
                        + "\"truncated\":false,\"updateCount\":" + (updateCount < 0 ? "null" : updateCount)
                        + ",\"elapsedMs\":" + (System.currentTimeMillis() - start) + "}");
                }
            }
        } catch (Throwable e) {
            OUT.println(errorJson(action, e, start));
        }
    }
}
