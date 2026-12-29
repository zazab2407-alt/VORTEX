import mongoose from 'mongoose';

/** A named counter, incremented atomically. Used for the global admin-event sequence. */
const schema = new mongoose.Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0, min: 0 } }, { versionKey: false });

export default mongoose.model('AdminEventCounter', schema, 'admineventcounters');
