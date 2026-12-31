import Sequelize, { Model } from 'sequelize';

// A list of missions sent by link (see src/app/utils/missions.js). Whoever has
// the token sees it. Made on the website: no user, the owner token edits it.
// Made in the app: requester_id is the sender (see LinkTaskController).
class MissionBoard extends Model {
  static init(sequelize) {
    super.init(
      {
        token: Sequelize.STRING(32),
        owner_token_hash: Sequelize.STRING(64),
        sender_name: Sequelize.STRING(40),
        recipient_name: Sequelize.STRING(40),
        missions: Sequelize.JSONB,
        expires_at: Sequelize.DATE,
        requester_id: Sequelize.INTEGER,
        canceled_at: Sequelize.DATE,
        done_notified_at: Sequelize.DATE,
      },
      {
        sequelize,
        tableName: 'mission_boards',
      }
    );
    return this;
  }
}

export default MissionBoard;
